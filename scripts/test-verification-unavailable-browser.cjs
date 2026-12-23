const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync('scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + '\nreturn connect;')(require);
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const mocks = {name:'synthetic-verification',setup(build){
    build.onResolve({filter:/^@\/components\/SmartImage$/},()=>({path:path.resolve('src/components/SmartImage.tsx')}));
    build.onResolve({filter:/^(next\/link|next\/navigation|convex\/react|@cvx\/|@\/components\/|\.\/DroneLicence|\.\/VerificationReuseClaim|\.\/useVerificationRefresh)/},args=>args.path==='@/components/IdVerify'?undefined:({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:process.cwd(),contents:args.path==='next/link'?`import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`:`import React from 'react';import {ConvexError} from 'convex/values';export const api={laterHandoverAuthority:{renterAvailability:'laterHandoverAuthority.renterAvailability'},bookings:{verificationProgress:'fixture'},checkout:{retrySavedCard:'fixture'},didit:{bookingSession:'fixture',retryRejected:'retry',refreshProgress:'refresh-progress'}},useRouter=()=>({}),useQuery=(ref,args)=>{if(ref==='laterHandoverAuthority.renterAvailability'&&globalThis.fixtureStalledHandoverReads!=null){globalThis.fixtureLastHandoverRead=args.readAttempt||0;return globalThis.fixtureLastHandoverRead>globalThis.fixtureStalledHandoverReads?true:undefined;} if(ref!=='fixture')return undefined; if(globalThis.fixtureStalledReads!=null){globalThis.fixtureStalledLastAttempt=args.readAttempt||0;if(globalThis.fixtureStalledLastAttempt<=globalThis.fixtureStalledReads)return undefined;} if(globalThis.fixtureDeadlineAt){globalThis.fixtureLastReadAttempt=args.readAttempt||0; if(globalThis.fixtureLastReadAttempt>globalThis.fixtureDeadlineBaseline)return {...globalThis.fixtureBooking,verificationWindowClosed:true,verificationAvailable:false};} return globalThis.fixtureBooking;},useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,query==='laterHandoverAuthority.renterAvailability'&&globalThis.fixtureLaterHandoverError ? (!args.readAttempt ? Error('private handover diagnostic') : true) : globalThis.fixtureReadError&&!args.readAttempt?Error('private fixture diagnostic'):useQuery(query,args)])),useAction=ref=>async(args)=>{if(ref==='refresh-progress'){globalThis.fixtureLinkedStatusCalls=(globalThis.fixtureLinkedStatusCalls||[]).concat(args);if(globalThis.fixtureStatusStall)return await new Promise(resolve=>{globalThis.fixtureResolveStatus=resolve});return {status:globalThis.fixtureLinkedStatusResult||'updated'}}globalThis.fixtureLastVerifyAction=ref;globalThis.fixtureRetryCalls=(globalThis.fixtureRetryCalls||0)+1;if(globalThis.fixtureActionCode)throw new ConvexError({code:globalThis.fixtureActionCode,message:'private provider details'});if(globalThis.fixtureActionError)throw new Error(globalThis.fixtureActionError);if(globalThis.fixtureDelay)return await new Promise(resolve=>{globalThis.fixtureResolve=resolve});return globalThis.fixtureActionResult||{url:'https://verify.didit.me/session/synthetic-test'}},useAccount=()=>globalThis.fixtureAccount||({token:'fixture-token',loading:false}),SmartImage=()=>null,IconCheck=()=>null,IconLock=()=>null,ManagementShell=({children,subtitle})=><><p>{subtitle}</p>{children}</>,DroneLicenceUpload=()=>null,VerificationReuseClaim=()=>null,useVerificationRefresh=(...args)=>{globalThis.__refreshArgs=args;return globalThis.fixtureRefreshError || globalThis.fixtureRefreshOffline || globalThis.fixtureManualReviewRefresh || args[5]==='booking_confirmation' ? {error:!!globalThis.fixtureRefreshError,offline:!!globalThis.fixtureRefreshOffline,checking:!!globalThis.fixtureRefreshBusy,retry:()=>{globalThis.fixtureManualRefreshes=(globalThis.fixtureManualRefreshes||0)+1}} : null};`}));
  }};
  const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {VerificationProgress} from './src/components/rentals/VerificationProgress';let root;globalThis.fixtureBookingId='synthetic-booking';globalThis.setNoBooking=token=>{globalThis.fixtureAccount={token,me:token==='foreign-token'?{email:'foreign@example.invalid'}:null,loading:false,signOut:async()=>{globalThis.fixtureLookupSignOutCalls=(globalThis.fixtureLookupSignOutCalls||0)+1;if(globalThis.fixtureLookupSignOut==='stall')await new Promise(()=>{});if(globalThis.fixtureLookupSignOut==='fail')throw Error('private account diagnostic');return globalThis.fixtureLookupSignOut!=='replaced'}};globalThis.fixtureBooking=null;if(!root)root=createRoot(document.getElementById('root'));root.render(<VerificationProgress bookingId={globalThis.fixtureBookingId} presentation="page"/>)};globalThis.setFixture=(status,mode,fulfilment='pickup',scheduled=false,approved=false,savedCard=false,verificationStatus='required',checks=null,archiveReady=approved,windowClosed=false,syncAvailable=false,shadowProposal=false)=>{globalThis.fixtureBooking={diditProviderPendingRevision:globalThis.fixturePendingRevision,verificationConfirmationIssue:globalThis.fixtureConfirmationIssue,rentalManagerSyncPending:globalThis.fixtureManagerSyncPending,verificationWaitingForBookingId:globalThis.fixtureWaitingVerificationSource,checkoutPaidAt:globalThis.fixturePaymentTime,_id:globalThis.fixtureBookingId,status,fulfilment,idVerifyStatus:approved?'verified':verificationStatus,verificationProvider:'didit',idVerificationSource:approved?'didit':undefined,paidConfirmedAt:approved?Date.now()-1000:undefined,verificationChecks:checks??(approved?{identity:'approved',selfie:'approved',address:'approved'}:null),verificationNote:globalThis.fixtureNote??(verificationStatus==='rejected'?'We could not read your photo ID clearly enough to verify it. Please use a valid photo ID and make sure the whole document, your photo and details are clear and well lit.':null),idVerifiedAt:approved?Date.now()-86400000:null,verificationExpiresAt:approved?Date.now()+86400000:null,verificationArchiveReady:archiveReady,verificationWindowClosed:windowClosed,lateVerificationApprovalBlocked:!!globalThis.fixtureLateApprovalBlocked,verificationDeadlineAt:globalThis.fixtureDeadlineAt,verificationSyncAvailable:syncAvailable,verificationRetryLimitUntil:globalThis.fixtureRetryLimitUntil,verificationRetryPending:!!globalThis.fixtureRetryPending,verificationRenewalProposalReady:shadowProposal,depositHoldAmount:savedCard?0:100,depositHoldStatus:scheduled?'scheduled':'pending',securityHoldPolicyVersion:scheduled?'2026-10-pickup-hold-v1':null,securityPolicyVersion:savedCard?'2026-10-saved-card-v1':null,savedCardStatus:savedCard?'saved':null,savedCardLimit:1000,depositAmount:0,verificationAvailable:scheduled,pickupTime:'09:00',lineItems:[{listingId:'synthetic-listing',title:'Synthetic camera',images:[],qty:1,start:Date.now()+(globalThis.fixtureConfirmationIssue==='rental_window_expired'?-86400000:86400000),end:Date.now()+2*86400000,pickupTime:'09:00'}],subtotal:100,total:100};if(!root)root=createRoot(document.getElementById('root'));root.render(<VerificationProgress bookingId={globalThis.fixtureBookingId} presentation={mode} autoStart={globalThis.fixtureAutoStart} checkoutSessionId={globalThis.fixtureCheckoutSessionId}/>)};`;
  const bundle=await esbuild.build({stdin:{contents:entry.replace("savedCardStatus:savedCard?'saved':null","savedCardStatus:savedCard?(globalThis.fixtureSavedCardStatus||'saved'):null"),resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,platform:'browser',jsx:'automatic',outdir:'out',loader:{'.css':'local-css'},plugins:[mocks]});
  const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text,componentCss=bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text??'';
  const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync('src/app/globals.css','utf8'),{from:path.resolve('src/app/globals.css')});
  const html='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="background:#111"><main id="root"></main><script src="/bundle.js"></script></body></html>';
  const server=http.createServer((request,response)=>{const files={'/':['text/html',html],'/account?rental=synthetic-booking&next=verification':['text/html','<h1>Fixture sign-in</h1>'],'/account?rental=sign-in-needed&next=verification':['text/html','<h1>Fixture sign-in</h1>'],'/style.css':['text/css',css.css+'\n'+componentCss],'/bundle.js':['text/javascript',js]},file=files[request.url];response.writeHead(file?200:404,{'Content-Type':file?.[0]??'text/plain'});response.end(file?.[1]??'Not found')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-verification-ui-'));
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temp, binary: '/opt/google/chrome/chrome' })).chrome;
  let client;
  try{
    let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await delay(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    client=await connect();
    await client.cmd('Page.enable');
    await client.cmd('Network.enable');
    await client.cmd('Network.setBlockedURLs',{urls:['https://verify.didit.me/*','https://verification.didit.me/*']});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate('typeof setFixture === "function"');attempt++)await delay(100);
    // A guest can reach verification using a checkout session without being
    // signed in. Every help action must work for that guest on both layouts.
    for (const width of [320, 1280]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      for (const verificationStatus of ['manual_review', 'rejected']) {
        await client.evaluate(`globalThis.fixtureBookingId='guest-help';globalThis.fixtureAccount={token:null,loading:false};globalThis.fixtureCheckoutSessionId='guest-session';globalThis.fixturePaymentTime=Date.now()-100;globalThis.fixtureNote='Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.';setFixture('pending_verification','page','pickup',true,false,false,${JSON.stringify(verificationStatus)})`);
        await delay(150);
        const links=await client.evaluate(`Array.from(document.querySelectorAll('a')).filter(link=>/Message the team|Contact the team|Open this rental’s chat/i.test(link.textContent)).map(link=>link.getAttribute('href'))`);
        assert(links.length>0, `${verificationStatus} at ${width}px exposes a help route`);
        assert(links.every(href=>href==='/contact'), `${verificationStatus} at ${width}px sends a guest to accessible support: ${links}`);
        assert.doesNotMatch(await client.evaluate('document.body.innerText'), /in your rental conversation/i, 'Guest wording matches the contact route');
      }
      await client.evaluate(`globalThis.fixtureNote='We could not complete the verification. You can retry the unsuccessful steps or contact the team from your rental conversation.';setFixture('pending_verification','page','pickup',true,false,false,'rejected')`);
      await delay(150);
      const retryCopy=await client.evaluate('document.body.innerText');
      assert.match(retryCopy,/retry the unsuccessful steps or contact the team for help/i);
      assert.doesNotMatch(retryCopy,/from your rental conversation/i);
    }
    await client.evaluate(`globalThis.fixtureAccount={token:'fixture-token',loading:false};globalThis.fixtureNote='Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.';setFixture('pending_verification','page','pickup',true,false,false,'rejected')`);
    await delay(150);
    assert.match(await client.evaluate('document.body.innerText'),/in your rental conversation/i,'Signed-in renters retain the rental-chat guidance');
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureCheckoutSessionId=undefined;globalThis.fixturePaymentTime=undefined;globalThis.fixtureNote=undefined;globalThis.fixtureBookingId='synthetic-booking'`);
    await client.evaluate('setNoBooking(null)');await delay(150);
    assert.equal(await client.evaluate(`document.querySelector('a').getAttribute('href')`),'/account?rental=synthetic-booking&next=verification');
    await client.evaluate(`setNoBooking('expired-token')`);await delay(150);
    assert.equal(await client.evaluate(`document.querySelector('a').getAttribute('href')`),'/account?rental=synthetic-booking&next=verification');
    await client.evaluate(`setNoBooking('foreign-token')`);await delay(150);
    assert((await client.evaluate('document.body.innerText')).includes('This rental is not available in this account'));
    assert.match(await client.evaluate('document.body.innerText'), /checked out as a guest with this email/);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification"] a').getAttribute('href')`), '/account#rentals');
    const switchButton = `document.querySelector('[aria-label="Rental verification"] button')`;
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    assert(await client.evaluate(`${switchButton}.getBoundingClientRect().height >= 44`));
    fs.writeFileSync('/tmp/dbc-verification-switch-account-1280.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
    assert.equal(await client.evaluate(`${switchButton}.textContent`),'Switch account');
    assert(await client.evaluate(`${switchButton}.getBoundingClientRect().height >= 44 && document.documentElement.scrollWidth <= innerWidth`));
    await client.evaluate(`globalThis.fixtureLookupSignOut='fail';${switchButton}.click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.querySelector('[role=status]')?.textContent.includes('Couldn’t sign out')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /Couldn’t sign out/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /private account diagnostic/);
    fs.writeFileSync('/tmp/dbc-verification-switch-account-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`{globalThis.fixtureLookupSignOut='stall';const timeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===45000?100:ms,...args);${switchButton}.click()}`);
    for(let i=0;i<30&&await client.evaluate(`${switchButton}.disabled`);i++)await delay(35);
    assert.equal(await client.evaluate(`${switchButton}.disabled`),false,'A hung sign-out returns control');
    assert.match(await client.evaluate('document.body.innerText'), /Couldn’t sign out/);
    assert.equal(await client.evaluate('globalThis.fixtureLookupSignOutCalls'),2);
    assert.equal(await client.evaluate('location.pathname'),'/');
    await client.evaluate(`globalThis.fixtureLookupSignOut='replaced';${switchButton}.click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('Your sign-in changed') || location.pathname !== '/'`).catch(()=>false);i++)await delay(35);
    assert.equal(await client.evaluate('location.pathname'),'/','A delayed account switch cannot send the newer account to the old rental');
    assert.match(await client.evaluate('document.body.innerText'), /Your sign-in changed/);
    await client.evaluate(`globalThis.fixtureLookupSignOut='success';${switchButton}.click()`);
    for(let i=0;i<35&&!await client.evaluate('location.pathname === "/account"').catch(()=>false);i++)await delay(50);
    assert.equal(await client.evaluate('location.pathname + location.search'),'/account?rental=synthetic-booking&next=verification');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let i=0;i<80&&!await client.evaluate('typeof setFixture === "function"').catch(()=>false);i++)await delay(50);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureBookingId='read-retry';globalThis.fixtureReadError=true;globalThis.fixtureRetryCalls=0;globalThis.fixturePaymentTime=Date.now()-1000;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(100);
    assert.match(await client.evaluate('document.body.innerText'), /couldn’t load your verification status/i);
    assert(await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Retry verification status');const css=getComputedStyle(button);return button.getBoundingClientRect().height>=44&&css.borderTopStyle!=='none'&&css.backgroundImage!=='none'})()`), 'Status retry is visibly presented as a primary action');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /private fixture diagnostic/);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('a')].find(link=>link.textContent.trim()==='Message the team')?.getAttribute('href')`), '/account?rental=read-retry#chat');
    const unavailableCapture=await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-verification-status-support-390.png',Buffer.from(unavailableCapture.data,'base64'));
    await client.evaluate(`(() => {const button=[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry verification status');button.focus();button.click()})()`);
    await delay(100);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Continue verification');
    assert.equal(await client.evaluate(`document.activeElement?.matches('[aria-label="Rental verification"] h2[tabindex="-1"]')`),true,'Keyboard focus moves to the recovered status');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'A fresh read does not open a new Didit session');
    await client.evaluate(`globalThis.fixtureReadError=false;globalThis.fixtureBookingId='read-stalls';globalThis.fixtureStalledReads=99;window.realReadTimeout=window.setTimeout;window.setTimeout=(fn,delay,...args)=>window.realReadTimeout(fn,delay===15000?175:delay,...args);setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    for(let i=0;i<40&&!await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Retry verification status')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /couldn’t load your verification status/i,'A silent status read still offers recovery');
    await client.evaluate(`document.querySelector('[aria-label="Rental verification"] button').click()`);await delay(65);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification"] button')?.textContent`),'Checking…');
    for(let i=0;i<40&&!await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Retry verification status')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /couldn’t load your verification status/i,'A stalled retry offers recovery again');
    await client.evaluate(`(() => {globalThis.fixtureStalledReads=globalThis.fixtureStalledLastAttempt;const button=document.querySelector('[aria-label="Rental verification"] button');button.focus();button.click()})()`);await delay(110);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Continue verification');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Recovery only retries the booking status read');
    assert.equal(await client.evaluate(`document.activeElement?.matches('[aria-label="Rental verification"] h2[tabindex="-1"]')`),true,'A timed-out read restores focus after retry');
    await client.evaluate('globalThis.fixtureStalledReads=null;window.setTimeout=window.realReadTimeout');

    await client.evaluate(`globalThis.fixtureReadError=false;globalThis.fixtureBookingId='deadline-elapses';globalThis.fixtureDeadlineAt=Date.now()+1500;globalThis.fixtureDeadlineBaseline=Number.MAX_SAFE_INTEGER;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(150);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Continue verification');
    await client.evaluate(`globalThis.fixtureDeadlineBaseline=globalThis.fixtureLastReadAttempt`);
    await delay(1550);
    assert.match(await client.evaluate('document.body.innerText'), /verification window has passed/i, 'An already-open page rechecks status at the cutoff');
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload button')`),false);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'The deadline refresh does not open a new session');
    await client.evaluate(`globalThis.fixtureDeadlineAt=null`);
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureBookingId='dependent-paid-rental';globalThis.fixtureRetryCalls=0;globalThis.fixturePaymentTime=Date.now()-1000;globalThis.fixtureWaitingVerificationSource='another-paid-rental';globalThis.fixtureAutoStart=true;setFixture('pending_verification','page','pickup',true,false,true,'required')`);await delay(150);
    const verifiedLink='/account/verification/another-paid-rental';
    const linkedState=await client.evaluate(`(()=>({href:document.querySelector('a[href="${verifiedLink}"]')?.getAttribute('href'),action:document.querySelector('#verification-upload button')?.textContent,calls:globalThis.fixtureRetryCalls,overflow:document.documentElement.scrollWidth>innerWidth}))()`);
    assert.deepEqual(linkedState,{href:verifiedLink,action:'Check status',calls:0,overflow:false},'Persisted shared verification presents the exact safe source on first paint without opening Didit');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('a')].find(link=>link.textContent.trim()==='View rental')?.getAttribute('href')`),'/account?rental=dependent-paid-rental&view=rental','View rental opens the exact rental details');
    assert(await client.evaluate(`[...document.querySelectorAll('a')].some(link=>link.textContent.trim()==='Message the team'&&link.getAttribute('href')==='/account?rental=dependent-paid-rental#chat')`),'The support action still opens the exact rental chat');
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`!!globalThis.fixtureLinkedStatusCalls?.length || globalThis.fixtureRetryCalls > 0`);i++)await delay(35);
    assert.deepEqual(await client.evaluate(`globalThis.fixtureLinkedStatusCalls`),[{bookingId:'another-paid-rental',accountToken:'fixture-token'}],'Check status reads the exact source rental with renter authorization');
    assert.equal(await client.evaluate(`globalThis.fixtureRetryCalls`),0,'Checking linked verification never calls the endpoint that creates sessions');
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload iframe')`),false);
    const rentalLayout=await client.evaluate(`(()=>{const photo=document.querySelector('[aria-label="Synthetic camera — photo unavailable"]');const title=[...document.querySelectorAll('h3')].find(item=>item.textContent.includes('Synthetic camera'));const p=photo?.parentElement?.getBoundingClientRect(),t=title?.getBoundingClientRect();return {photo:!!photo,photoRight:p?.right,titleLeft:t?.left,titleRight:t?.right,titleWidth:t?.width,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert(rentalLayout.photo&&rentalLayout.titleLeft>=rentalLayout.photoRight&&rentalLayout.titleRight<=390&&rentalLayout.titleWidth>150&&!rentalLayout.overflow,JSON.stringify(rentalLayout));
    const linkedImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-shared-rental-verification-390.png',Buffer.from(linkedImage.data,'base64'));
    await client.evaluate(`{
      const timeout=window.setTimeout;
      globalThis.restoreLinkedTimeout=()=>{window.setTimeout=timeout;};
      window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===45000?90:ms,...args);
      globalThis.fixtureStatusStall=true;
      document.querySelector('#verification-upload button').click();
    }`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('couldn’t check the other rental’s verification')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /couldn’t check the other rental’s verification/);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Check status');
    assert.equal(await client.evaluate(`globalThis.fixtureRetryCalls`),0,'A linked reader timeout does not retry the provider session');
    await client.evaluate(`globalThis.fixtureStatusStall=false;globalThis.restoreLinkedTimeout();globalThis.fixtureLinkedStatusCalls=[globalThis.fixtureLinkedStatusCalls[0]]`);
    await client.evaluate(`globalThis.fixtureAutoStart=false;globalThis.fixtureWaitingVerificationSource=null;setFixture('pending_verification','page','pickup',true,false,true,'required')`);await delay(150);
    const releasedLink=await client.evaluate(`(()=>({linked:!!document.querySelector('a[href="${verifiedLink}"]'),action:document.querySelector('#verification-upload button')?.textContent,calls:globalThis.fixtureRetryCalls}))()`);
    assert.deepEqual(releasedLink,{linked:false,action:'Continue verification',calls:0},'The source can clear while the dependent stays required and the renter can continue independently');
    await client.evaluate(`globalThis.fixtureActionResult={waitingForBookingId:'provider-linked-paid-rental'};document.querySelector('#verification-upload button').click()`);
    await delay(80);
    const providerLinked=await client.evaluate(`(() => ({
      href:[...document.querySelectorAll('a')].find(link=>link.textContent.includes('Open that rental'))?.getAttribute('href'),
      frame:!!document.querySelector('#verification-upload iframe'),
      calls:globalThis.fixtureRetryCalls
    }))()`);
    assert.deepEqual(providerLinked,{href:'/account/verification/provider-linked-paid-rental',frame:false,calls:1},'A server-detected concurrent rental also leads directly to its verification without opening a new frame');
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`globalThis.fixtureLinkedStatusCalls?.length>1 || globalThis.fixtureRetryCalls>1`);i++)await delay(35);
    assert.equal(await client.evaluate(`globalThis.fixtureLinkedStatusCalls.at(-1)?.bookingId`),'provider-linked-paid-rental','A dependency discovered by Didit also uses read-only status');
    assert.equal(await client.evaluate(`globalThis.fixtureRetryCalls`),1,'Status read after dynamic discovery never opens another session');
    await client.evaluate(`globalThis.fixtureLinkedStatusResult='late_approved';document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`!!document.querySelector('#verification-upload [role="alert"]')`);i++)await delay(35);
    const lateLinked = await client.evaluate(`(()=>{const failure=document.querySelector('#verification-upload [role="alert"]');return {
      text:failure?.innerText,
      chat:failure?.querySelector('a')?.getAttribute('href'),
      retry:!!document.querySelector('#verification-upload button'),
      calls:globalThis.fixtureRetryCalls,
    }})()`);
    assert.match(lateLinked.text,/Didit approved after the other rental’s verification deadline/);
    assert.equal(lateLinked.chat,'/account?rental=dependent-paid-rental#chat');
    assert.equal(lateLinked.retry,false,'A source approved after cutoff needs team help before retrying');
    assert.equal(lateLinked.calls,1,'Late approval does not start a second Didit session');
    await client.evaluate(`globalThis.fixtureWaitingVerificationSource='replacement-source';globalThis.fixtureLinkedStatusResult='late';setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Check status','A new source does not inherit the obsolete deadline error');
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`!!document.querySelector('#verification-upload [role="alert"]')`);i++)await delay(35);
    assert.match(await client.evaluate(`document.querySelector('#verification-upload [role="alert"]')?.innerText`),/verification deadline passed before approval/);
    await client.evaluate(`globalThis.fixtureBookingId='second-dependent-paid-rental';globalThis.fixtureWaitingVerificationSource=null;globalThis.fixtureRetryCalls=0;globalThis.fixtureActionResult={waitingForBookingId:'provider-linked-paid-rental'};globalThis.fixtureLinkedStatusResult=null;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.querySelector('#verification-upload button')?.textContent==='Check status'`);i++)await delay(35);
    await client.evaluate(`globalThis.fixtureLinkedStatusResult='closed';document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('That verification is no longer open')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'),/That verification is no longer open/);
    assert.equal(await client.evaluate(`globalThis.fixtureRetryCalls`),1,'A stale source cannot initiate a new session');
    assert.equal(await client.evaluate(`!!document.querySelector('a[href="/account/verification/provider-linked-paid-rental"]')`),false,'A source learned from an action is removed once it closes');
    await client.evaluate(`globalThis.fixtureLinkedStatusResult=null`);
    await client.evaluate('globalThis.fixtureActionResult=undefined;globalThis.fixtureRetryCalls=0');

    await client.evaluate(`globalThis.fixtureRefreshError=true;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    const recoveryAction = await client.evaluate(`(() => {
      const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Check status again');
      return button && {height:button.getBoundingClientRect().height,disabled:button.disabled};
    })()`);
    assert(recoveryAction?.height>=44 && !recoveryAction.disabled,'A delayed verification result provides a visible touch-sized retry');
    await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent==='Check status again').click()`);
    assert.equal(await client.evaluate('globalThis.fixtureManualRefreshes'),1,'Retry checks status on the current rental');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Retry never opens a new provider session');
    const refreshShot=await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-verification-status-retry-390.png',Buffer.from(refreshShot.data,'base64'));
    await client.evaluate(`globalThis.fixtureRefreshBusy=true;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    assert(await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent==='Checking status…')?.getAttribute('aria-disabled')==='true'`),'The renter sees that the status request is pending');
    await client.evaluate(`globalThis.fixtureRefreshBusy=false;globalThis.fixtureRefreshError=false;globalThis.fixtureRefreshOffline=true;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    assert.match(await client.evaluate('document.body.innerText'), /offline.*reconnect.*saved progress/i);
    assert.equal(await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Waiting for connection');button.click();return button.getAttribute('aria-disabled')})()`),'true');
    assert.equal(await client.evaluate('globalThis.fixtureManualRefreshes'),1,'Offline status does not issue another refresh');
    fs.writeFileSync('/tmp/dbc-verification-offline-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`globalThis.fixtureBookingId='offline-upload';globalThis.fixtureDelay=true;Object.defineProperty(navigator,'onLine',{configurable:true,value:false});setFixture('pending_verification','page','pickup',true,false,true,'required');window.dispatchEvent(new Event('offline'));`);
    await delay(80);
    const uploadOffline = await client.evaluate(`(()=>{const button=document.querySelector('#verification-upload button');button.click();return {text:button.innerText,disabled:button.getAttribute('aria-disabled')};})()`);
    assert.deepEqual(uploadOffline,{text:'Reconnect to continue verification',disabled:'true'});
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Offline upload cannot start or resume a Didit session');
    fs.writeFileSync('/tmp/dbc-verification-upload-offline-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`delete navigator.onLine;window.dispatchEvent(new Event('online'));globalThis.fixtureDelay=false;`);
    await delay(80);
    const uploadOnline=await client.evaluate(`(()=>{const button=document.querySelector('#verification-upload button');return {text:button.innerText,disabled:button.getAttribute('aria-disabled')};})()`);
    assert.deepEqual(uploadOnline,{text:'Continue verification',disabled:'false'});
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Reconnection leaves a manual upload action ready without opening it');
    await client.evaluate(`globalThis.fixtureBookingId='offline-auto-upload';globalThis.fixtureAutoStart=true;globalThis.fixtureActionResult={waitingForBookingId:'offline-source-booking'};Object.defineProperty(navigator,'onLine',{configurable:true,value:false});setFixture('pending_verification','page','pickup',true,false,true,'required');window.dispatchEvent(new Event('offline'));`);
    await delay(80);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Automatic opening waits while already offline');
    await client.evaluate(`delete navigator.onLine;window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('online'));`);
    await delay(80);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),1,'Automatic opening resumes once after reconnection');
    await client.evaluate(`globalThis.fixtureBookingId='offline-upload';globalThis.fixtureAutoStart=false;globalThis.fixtureActionResult=undefined;globalThis.fixtureRetryCalls=0;setFixture('pending_verification','page','pickup',true,false,true,'required')`);
    await delay(80);
    await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent==='Waiting for connection').focus();globalThis.fixtureRefreshOffline=false;setFixture('pending_verification','page','pickup',true,false,true,'required')`);await delay(80);
    assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'Payment received — complete verification','When the focused recovery action disappears, focus reaches current verification progress');
    await client.evaluate(`globalThis.fixtureRefreshError=true;setFixture('pending_verification','page','pickup',true,false,true,'required')`);await delay(80);
    await client.evaluate(`{[...document.querySelectorAll('button')].find(item=>item.textContent==='Check status again').focus();const other=document.createElement('button');other.id='status-refresh-other';document.body.append(other);other.focus();globalThis.fixtureRefreshError=false;setFixture('pending_verification','page','pickup',true,false,true,'required')}`);await delay(80);
    assert.equal(await client.evaluate('document.activeElement?.id'),'status-refresh-other','A successful refresh leaves deliberate keyboard navigation alone');
    await client.evaluate(`document.querySelector('#status-refresh-other').remove()`);
    await client.evaluate(`globalThis.fixtureBookingId='revision-checking';globalThis.fixturePaymentTime=Date.now()-100;globalThis.fixturePendingRevision=4;globalThis.fixtureRetryCalls=0;globalThis.fixtureDelay=true;globalThis.fixtureAutoStart=true;setFixture('pending_verification','page','pickup',true,false,true,'processing')`);await delay(150);
    const checkingRevision=await client.evaluate(`({heading:document.querySelector('[aria-label="Rental verification"] h2')?.textContent,calls:globalThis.fixtureRetryCalls,hasUpload:!!document.querySelector('#verification-upload button, #verification-upload iframe'),refresh:globalThis.__refreshArgs[4]})`);
    assert.deepEqual(checkingRevision,{heading:'Verification is being checked',calls:0,hasUpload:false,refresh:true},'A pending provider revision must not ask renters to upload again or open a session automatically');
    await client.evaluate(`globalThis.fixturePendingRevision=null;globalThis.fixtureBookingId='manual-provider-approval';globalThis.fixtureManualReviewRefresh=true;setFixture('pending_verification','page','pickup',true,false,true,'manual_review',null,false,false,true)`);
    await delay(120);
    const revisionCheck = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Check verification status')`;
    assert.equal(await client.evaluate(`Boolean(${revisionCheck})`),true,'After staff approves in Didit, a renter can check the still-pending booking without starting over');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/complete verification; we will confirm/i,'The page header does not ask a renter to act while Didit reviews the documents');
    const beforeRevisionRefresh = await client.evaluate('globalThis.fixtureManualRefreshes ?? 0');
    await client.evaluate(`(${revisionCheck}).click()`);
    assert.equal(await client.evaluate('globalThis.fixtureManualRefreshes'),beforeRevisionRefresh+1,'The button only requests a verification status read');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0,'Waiting for the review result cannot open a new Didit session');
    await client.evaluate(`setFixture('pending_verification','page','pickup',true,false,true,'manual_review',null,false,true,true)`);
    await delay(80);
    assert.equal(await client.evaluate(`Boolean(${revisionCheck})`),true,'After cutoff the renter can still check whether an earlier decision was recorded in time');
    assert.match(await client.evaluate('document.body.innerText'),/verification window has passed/i);
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload button, #verification-upload iframe')`),false,'The cutoff remains closed to uploads');
    await client.evaluate(`globalThis.fixtureLateApprovalBlocked=true;setFixture('pending_verification','page','pickup',true,false,true,'manual_review',null,false,true,true)`);
    await delay(80);
    assert.equal(await client.evaluate(`Boolean(${revisionCheck})`),false,'A confirmed late decision removes the redundant status check');
    await client.evaluate(`globalThis.fixtureLateApprovalBlocked=false`);
    await client.evaluate(`setFixture('pending_verification','page','pickup',true,false,true,'manual_review',null,false,false,true)`);
    await delay(80);
    await client.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
    const manualStatusImage=await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-verification-manual-review-390.png',Buffer.from(manualStatusImage.data,'base64'));
    await client.evaluate(`globalThis.fixtureManualReviewRefresh=false`);
    await client.evaluate(`globalThis.fixtureBookingId='ambiguous-renter-retry';globalThis.fixtureRetryPending=true;globalThis.fixtureManualReviewRefresh=true;setFixture('pending_verification','page','pickup',true,false,true,'requires_input',null,false,false,true)`);
    await delay(120);
    assert.match(await client.evaluate('document.body.innerText'),/whether Didit accepted your retry/);
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload button, #verification-upload iframe')`),false);
    const callsBeforePendingRefresh=await client.evaluate('globalThis.fixtureManualRefreshes');
    await client.evaluate(`(${revisionCheck}).click()`);
    assert.equal(await client.evaluate('globalThis.fixtureManualRefreshes'),callsBeforePendingRefresh+1,'A dispatched retry can be reconciled without reopening the session');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),0);
    await client.evaluate(`globalThis.fixtureRetryPending=false;globalThis.fixtureManualReviewRefresh=false`);
    await client.evaluate(`globalThis.fixturePendingRevision=null;globalThis.fixtureAutoStart=false;setFixture('pending_verification','page','pickup',true,false,true,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Replace proof of address','The upload action reappears when the checked result actually asks for a replacement');
    for(const [id,checks,label,call] of [
      ['photo',{identity:'requires_input',selfie:'approved',address:'approved'},'Replace photo ID','fixture'],
      ['selfie',{identity:'approved',selfie:'requires_input',address:'approved'},'Redo selfie check','fixture'],
      ['address',{identity:'approved',selfie:'approved',address:'requires_input'},'Replace proof of address','fixture'],
      ['multiple',{identity:'requires_input',selfie:'approved',address:'rejected'},'Review requested steps','fixture'],
      ['expired-id',{identity:'requires_input',selfie:'approved',address:'approved'},'Replace photo ID','retry'],
    ]){
      await client.evaluate(`globalThis.fixtureBookingId='replacement-${id}';globalThis.fixtureNote=${JSON.stringify(id==='expired-id'?'Your photo ID has expired. Upload a current ID to continue verification.':null)};globalThis.fixtureDelay=false;globalThis.fixtureActionResult={updated:true};setFixture('pending_verification','page','pickup',true,false,true,'requires_input',${JSON.stringify(checks)})`);
      await delay(80);
      assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),label,'The next step names what Didit needs');
      await client.evaluate(`document.querySelector('#verification-upload button').click()`);
      await delay(80);
      assert.equal(await client.evaluate('globalThis.fixtureLastVerifyAction'),call,'The document label never changes the provider recovery method');
    }
    for (const [reason,note] of [
      ['expired','The verification link expired. Start a new check before handover.'],
      ['abandoned','The verification was not completed. Start a new check before handover.'],
    ]) {
      await client.evaluate(`globalThis.fixtureBookingId='restart-${reason}';globalThis.fixtureAutoStart=true;globalThis.fixtureRetryCalls=0;globalThis.fixtureNote=${JSON.stringify(note)};globalThis.fixtureActionResult={updated:true};setFixture('pending_verification','page','pickup',true,false,true,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);
      await delay(120);
      assert.equal(await client.evaluate("globalThis.fixtureRetryCalls"),0,'A fresh session starts only on the renter’s request');
      assert.equal(await client.evaluate(`document.querySelector('#verification-upload button')?.textContent`),'Restart verification');
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification"] h2')?.textContent`),'Restart your verification');
      assert((await client.evaluate('document.body.innerText')).includes(note));
      assert.doesNotMatch(await client.evaluate('document.body.innerText'), /Check passed/);
      await client.evaluate(`document.querySelector('#verification-upload button').click()`);
      await delay(70);
      assert.equal(await client.evaluate('globalThis.fixtureLastVerifyAction'),'fixture','A terminal session uses the guarded new-session action, not document resubmission');
    }
    await client.evaluate('globalThis.fixtureAutoStart=false');
    await client.evaluate('globalThis.fixtureNote=undefined;globalThis.fixtureActionResult=undefined');
    for (const [status, paid, enabled] of [['pending_verification',true,true],['pending_verification',false,false],['confirmed',true,false],['returned',true,false]]) {
      await client.evaluate(`globalThis.fixtureBookingId='approved-awaiting-confirmation';globalThis.fixturePaymentTime=${paid?'Date.now()-100':'undefined'};setFixture('${status}','page','pickup',true,true,true,'required',null,true,false,true)`);
      await delay(80);
      const recovery = await client.evaluate(`({checks:__refreshArgs[4],once:__refreshArgs[5],start:document.querySelector('#verification-upload button')?.textContent})`);
      assert.equal(recovery.checks, enabled, `Only approved paid pending bookings retry confirmation from this page (${status}, paid=${paid})`);
      if (enabled) assert.equal(recovery.once, 'booking_confirmation', 'An already approved booking needs one confirmation-recovery check');
      assert.equal(recovery.start, undefined, 'An approved booking is never asked to open a second verification');
      if (enabled) {
        const checkBookingStatus = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Check booking status')`;
        assert(await client.evaluate(`!!(${checkBookingStatus})`),'A paid approved booking waiting on confirmation always offers a status check even before the automatic read reports an error');
        const openingCalls = await client.evaluate('globalThis.fixtureRetryCalls');
        const statusReads = await client.evaluate('globalThis.fixtureManualRefreshes ?? 0');
        await client.evaluate(`(${checkBookingStatus}).click()`);
        assert.equal(await client.evaluate('globalThis.fixtureManualRefreshes'),statusReads+1);
        assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),openingCalls,'Checking booking status does not open a new verification session');
      }
    }
    for (const status of ['pending_verification','confirmed']) {
      await client.evaluate(`globalThis.fixturePaymentTime=Date.now()-100;setFixture('${status}','page','pickup',true,true,true,'required',{identity:'approved',selfie:'approved',address:'review'},true,false,true)`);
      await delay(80);
      const recovery=await client.evaluate(`({active:__refreshArgs[4],purpose:__refreshArgs[5],upload:!!document.querySelector('#verification-upload button, #verification-upload iframe')})`);
      assert.deepEqual(recovery,{active:true,purpose:null,upload:false},'An incomplete stored verification reads the existing Didit decision before trying booking confirmation or opening uploads');
    }
    await client.evaluate(`globalThis.fixtureDelay=false;`);
    await client.evaluate(`globalThis.fixtureWaitingVerificationSource=undefined;globalThis.fixturePaymentTime=undefined;globalThis.fixtureBookingId='synthetic-booking'`);
    await client.evaluate('globalThis.fixtureAccount=undefined');
    for(const width of [320,390,640,1440])for(const mode of ['embedded','page'])for(const status of ['confirmed','pending_payment']){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await client.evaluate(`setFixture(${JSON.stringify(status)},${JSON.stringify(mode)})`);await delay(150);
      const state=await client.evaluate(`({text:document.body.innerText,href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),overflow:document.documentElement.scrollWidth>innerWidth})`);
      assert.equal(state.overflow,false,`No horizontal overflow at ${width}px`);
      if(status==='confirmed'){assert(state.text.includes('Verification is unavailable right now.'));assert(!state.text.includes('Complete your rental payment'));assert.equal(state.href,'/account?rental=synthetic-booking#chat')}else assert(state.text.includes('Complete your rental payment before verification can begin.'));
      const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-verification-unavailable-${width}-${mode}-${status}.png`,Buffer.from(image.data,'base64'));
    }
    for(const width of [320,390,640,1440])for(const fulfilment of ['delivery','pickup']){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await client.evaluate(`setFixture('confirmed','page',${JSON.stringify(fulfilment)},true)`);await delay(150);
      const state=await client.evaluate(`({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth})`);
      assert.equal(state.overflow,false);assert(state.text.includes(`Ready for ${fulfilment}`));assert(state.text.includes(`Complete verification to get ready for ${fulfilment}.`));assert(state.text.includes(`Card hold at ${fulfilment}`));
      const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-verification-fulfilment-${width}-${fulfilment}.png`,Buffer.from(image.data,'base64'));
      await client.evaluate(`setFixture('confirmed','page',${JSON.stringify(fulfilment)},true,true)`);await delay(150);
      const approved=await client.evaluate('document.body.innerText');assert(approved.includes(`Your documents are approved. Check your ${fulfilment} details below.`));
      await client.evaluate(`setFixture('confirmed','page',${JSON.stringify(fulfilment)},true,true,true)`);await delay(150);
      const savedCard=await client.evaluate('document.body.innerText');assert(savedCard.includes(`Your documents are approved. Check your ${fulfilment} details below.`));
    }
    await client.evaluate(`globalThis.fixtureBookingId='passed-pickup';globalThis.fixturePaymentTime=Date.now()-1000;globalThis.fixtureConfirmationIssue='rental_window_expired';globalThis.fixtureManagerSyncPending=true;setFixture('pending_verification','page','pickup',true,true,true,'verified',null,true,false,true)`);await delay(150);
    assert.match(await client.evaluate('document.body.innerText'), /Rental dates need updating/);
    assert.match(await client.evaluate('document.body.innerText'), /arrange new dates/);
    assert.match(await client.evaluate('document.body.innerText'), /New dates needed/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /Check booking status|reservation syncing|Your kit is reserved|Ready for pickup/);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('a')].find(link=>link.textContent.trim()==='Message the team')?.getAttribute('href')`),'/account?rental=passed-pickup#chat');
    const dateCorrectionImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verified-date-correction.png',Buffer.from(dateCorrectionImage.data,'base64'));
    await client.evaluate(`globalThis.fixtureConfirmationIssue=null;globalThis.fixtureManagerSyncPending=false;globalThis.fixtureBookingId='synthetic-booking'`);
    await client.evaluate(`globalThis.fixtureSavedCardStatus='needs_setup';globalThis.fixtureRetryCalls=0;setFixture('confirmed','page','pickup',true,true,true)`);await delay(150);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Check saved card again')`),true,'The card action describes checking the existing card');
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Check saved card again').click()`);await delay(100);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),1,'The clearly labelled control invokes the existing card check');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental saved-card setup"] [role="status"]').textContent`),/Check finished.*message the team/i,'A finished check gives the renter a support path without claiming the card is saved');
    await client.evaluate(`globalThis.fixtureActionError='Connection lost';Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Check saved card again').click()`);await delay(100);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental saved-card setup"] [role="alert"]').textContent`),/couldn’t confirm the card check/i,'A lost response does not claim the card failed');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental saved-card setup"] [role="alert"] a').getAttribute('href')`),'/account?rental=synthetic-booking#chat');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Rental saved-card setup"]').textContent`),/Check finished|could not be confirmed/i);
    await client.evaluate(`{
      globalThis.fixtureActionError=undefined;
      globalThis.fixtureDelay=true;
      const original=window.setTimeout;
      window.restoreCardTimeout=()=>{window.setTimeout=original};
      window.setTimeout=(fn,ms,...args)=>original(fn,ms===45000?80:ms,...args);
      [...document.querySelectorAll('button')].find(button=>button.textContent==='Check saved card again').click();
    }`);
    const savedCardPanel = `document.querySelector('[aria-label="Rental saved-card setup"]')`;
    const refreshCard = `[...${savedCardPanel}.querySelectorAll('button')].find(button=>button.textContent==='Refresh card status')`;
    for (let attempt=0;attempt<30&&!await client.evaluate(`!!(${refreshCard})`);attempt++) await delay(50);
    assert(await client.evaluate(`!!(${refreshCard})`),'A stalled action has a status-only recovery control');
    assert.equal(await client.evaluate(`${savedCardPanel}.querySelectorAll('button').length`),1,'Status refresh replaces the pending control without duplicating buttons');
    await client.evaluate(`${savedCardPanel}.scrollIntoView({block:'center',behavior:'instant'})`);
    const savedCardDelayPreview=await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-verification-card-status-delayed.png',Buffer.from(savedCardDelayPreview.data,'base64'));
    const cardCalls = await client.evaluate('globalThis.fixtureRetryCalls');
    await client.evaluate(`(${refreshCard}).click()`);
    await delay(100);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),cardCalls,'Refreshing card status does not send another Stripe-backed check');
    await client.evaluate(`globalThis.fixtureResolve();globalThis.fixtureDelay=false;window.restoreCardTimeout()`);
    await delay(100);
    assert.match(await client.evaluate(`${savedCardPanel}.querySelector('[role="status"]').textContent`),/Check finished/i);
    await client.evaluate(`globalThis.fixtureActionError=undefined;globalThis.fixtureSavedCardStatus='saved';setFixture('confirmed','page','pickup',true,true,true)`);await delay(100);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Rental saved-card setup"]').textContent`),/couldn’t confirm the card check|Check finished/i,'Stale check notices disappear once the authoritative card status is saved');
    await client.evaluate(`globalThis.fixtureBookingId='paid-card-read';globalThis.fixtureSavedCardStatus='awaiting_payment';globalThis.fixturePaymentTime=Date.now()-1000;globalThis.fixtureRetryCalls=0;setFixture('pending_verification','page','pickup',true,true,true)`);await delay(100);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check saved card again').click()`);await delay(100);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),1,'A paid pending rental can recover an interrupted saved-card receipt even while its card field still reads awaiting_payment');
    await client.evaluate(`globalThis.fixtureBookingId='unpaid-card-read';globalThis.fixturePaymentTime=undefined;setFixture('pending_verification','page','pickup',true,true,true)`);await delay(100);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Check saved card again')`),false,'A pending rental without payment evidence cannot retry card setup');
    await client.evaluate(`globalThis.fixtureSavedCardStatus=undefined;globalThis.fixtureNote='Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.'`);
    for(const rentalStatus of ['confirmed','pending_verification']) {
      for (const presentation of ['page','embedded']) {
      await client.evaluate(`globalThis.fixtureBookingId='declined-address';globalThis.fixturePaymentTime=Date.now()-100;setFixture('${rentalStatus}','${presentation}','pickup',true,false,false,'rejected',{identity:'approved',selfie:'approved',address:'rejected'})`);await delay(100);
      const blocked=await client.evaluate(`({text:document.body.innerText,retry:Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Try verification again'))})`);
      assert(!blocked.text.includes('Try again below')&&!blocked.retry,`${rentalStatus}: a non-retryable decline must not promise a missing retry button`);
      assert(blocked.text.includes('Message the team for help.'),`${rentalStatus}: the renter receives a clear next step`);
      assert.match(blocked.text,/Didit did not approve your proof of address\. Message the team for help\./,
        `${rentalStatus} ${presentation}: the read-only view names the declined document in its outcome summary`);
      assert(await client.evaluate(`[...document.querySelectorAll('a')].some(link=>link.textContent.trim()==='Message the team' && link.getAttribute('href')==='/account?rental=declined-address#chat')`));
      assert.doesNotMatch(blocked.text,/Complete verification to get ready|Complete verification; we will confirm/i,'The page header does not promise a blocked self-service path');
      }
    }
    await client.evaluate(`globalThis.fixtureNote=undefined`);
    for(const width of [320,390,640,1440])for(const [status,headline,detail] of [['processing','Verification in progress','Verification is unavailable right now. Message the team for help.'],['manual_review','Your verification needs review','Verification is unavailable right now. Message the team for help.'],['requires_input','Continue verification',"Follow Didit's instructions to continue verification."],['rejected','Verification needs attention','Verification could not be completed. See the options below.']]){
      const canResume=status==='requires_input'||status==='rejected';
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await client.evaluate(`setFixture('confirmed','page','pickup',${canResume},false,false,${JSON.stringify(status)})`);await delay(150);
      const state=await client.evaluate(`({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth})`);assert(!state.overflow);assert(state.text.includes(headline),status);assert(state.text.includes(detail),status);
      assert(!state.text.includes('Required'),`${status}: unknown document results must not be presented as missing uploads`);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental verification"] > div > div > span')`),false,'The panel heading and progress step provide the status without a duplicate pill');
      if(status==='rejected'){assert(state.text.includes('We could not read your photo ID clearly enough'), 'The customer can see the safe provider explanation');assert(state.text.includes('Try verification again'),'A rejected renter can see the retry button');}
      if(status==='processing'){assert(!state.text.includes('Continue verification'),'A renter without a resumable Didit session is not offered a dead-end retry');assert(!state.text.includes('documents are being checked'))}
      const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-verification-state-${width}-${status}.png`,Buffer.from(image.data,'base64'));
    }
    for (const width of [320,1280]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      for (const [status,pending,heading] of [
        ['pending_verification',true,'Rental is closing without pickup'],
        ['no_handover_closed',false,'Rental closed without pickup'],
      ]) {
        await client.evaluate(`globalThis.fixturePaymentTime=Date.now()-100;setFixture('${status}','page','pickup',true,false,false,'rejected',null,false,true);globalThis.fixtureBooking.noHandoverClosurePending=${pending}`);
        await delay(120);
        const state=await client.evaluate(`({text:document.body.innerText,upload:!!document.querySelector('#verification-upload'),current:!!document.querySelector('[aria-current=step]'),overflow:document.documentElement.scrollWidth>innerWidth})`);
        assert(state.text.includes(heading));
        assert.doesNotMatch(state.text,/Awaiting payment|paid rental remains pending|Try verification again|Card hold at pickup|Ready for pickup/);
        assert(!state.upload&&!state.current&&!state.overflow);
        fs.writeFileSync(`/tmp/dbc-verification-no-handover-${width}-${status}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-reused-then-retry';globalThis.fixtureActionResult={reused:true};setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(150);
    assert((await client.evaluate('document.body.innerText')).includes('recent verification has been reused'));
    await client.evaluate(`globalThis.fixtureActionResult=undefined;setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    const recoveredRetry=await client.evaluate(`({text:document.body.innerText,button:Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace proof of address'))?.getBoundingClientRect().toJSON(),overflow:document.documentElement.scrollWidth>innerWidth})`);
    assert(recoveredRetry.button&&recoveredRetry.button.width>0&&recoveredRetry.button.right<=390,'a new document request restores the retry button after reuse');assert(!recoveredRetry.text.includes('recent verification has been reused'));assert(!recoveredRetry.overflow);
    const recoveredShot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verification-reuse-retry-390.png',Buffer.from(recoveredShot.data,'base64'));
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-stale-response';globalThis.fixtureDelay=true;setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(100);
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    await client.evaluate(`globalThis.fixtureDelay=false;globalThis.fixtureResolve({reused:true})`);await delay(150);
    const staleResponse=await client.evaluate('document.body.innerText');assert(staleResponse.includes('Replace proof of address'),'a stale response cannot hide the new retry button');assert(!staleResponse.includes('recent verification has been reused'),'a stale response cannot claim the updated verification was reused');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-overlapping-open';globalThis.fixtureDelay=true;globalThis.fixtureRetryCalls=0;setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(100);
    await client.evaluate(`globalThis.oldVerificationResolve=globalThis.fixtureResolve;setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace proof of address'))?.disabled`),false,'a changed verification state is not blocked by a hung previous request');
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace proof of address')).click()`);await delay(100);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),2,'the updated state can start its own provider request');
    await client.evaluate(`globalThis.newVerificationResolve=globalThis.fixtureResolve;globalThis.oldVerificationResolve({url:'https://verify.didit.me/session/old-synthetic'})`);await delay(150);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Opening'))?.getAttribute('aria-disabled')`),'true','the old response cannot unlock the newer in-flight request');
    assert.equal(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),false,'the old response cannot open its stale provider session');
    await client.evaluate(`globalThis.fixtureDelay=false;globalThis.newVerificationResolve({url:'https://verify.didit.me/session/new-synthetic'})`);await delay(150);
    assert.match(await client.evaluate(`document.querySelector('iframe[title="Identity, selfie and address verification"]')?.src`),/new-synthetic/,'the current provider request opens the current session');
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    assert.match(await client.evaluate(`document.querySelector('iframe[title="Identity, selfie and address verification"]')?.src`),/new-synthetic/,'an equivalent provider update does not interrupt an in-progress upload');
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'requires_input',selfie:'approved',address:'approved'})`);await delay(150);
    assert.equal(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),false,'a different requested document closes the previous iframe even when the overall status is unchanged');
    await client.evaluate(`globalThis.fixtureDelay=true;Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace photo ID')).click()`);await delay(100);
    await client.evaluate(`globalThis.staleDocumentResolve=globalThis.fixtureResolve;setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    await client.evaluate(`globalThis.fixtureDelay=false;globalThis.staleDocumentResolve({url:'https://verify.didit.me/session/old-document'})`);await delay(150);
    assert.equal(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),false,'a delayed response for a superseded document cannot reopen its iframe');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace proof of address'))?.disabled`),false,'the renter can open the current requested document');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-account-switch';globalThis.fixtureAccount={token:'first-account',loading:false};globalThis.fixtureDelay=true;setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(100);
    await client.evaluate(`globalThis.fixtureAccount={token:'second-account',loading:false};setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`globalThis.fixtureDelay=false;globalThis.fixtureResolve({url:'https://verify.didit.me/session/first-account-private'})`);await delay(150);
    const switched=await client.evaluate(`({text:document.body.innerText,frame:document.querySelector('iframe[title="Identity, selfie and address verification"]')?.src})`);assert(!switched.frame,'a delayed provider link from the previous account cannot appear after switching accounts');assert(switched.text.includes('Continue verification'));
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureBookingId='synthetic-proposal-change';setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'})`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Replace proof of address')).click()`);await delay(150);
    assert(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`));
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'requires_input',{identity:'approved',selfie:'approved',address:'requires_input'},false,false,false,true)`);await delay(150);
    assert.equal(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),false,'the regular Didit iframe cannot carry over into a proposed-date verification');
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureBookingId='synthetic-approval-reopened';setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(150);
    assert(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`));
    await client.evaluate(`setFixture('confirmed','page','pickup',true,true,false,'required')`);await delay(150);
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    assert.equal(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),false,'a later verification cannot reopen a stale session from before approval');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-booking';globalThis.fixtureRetryCalls=0;setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    const resumable=await client.evaluate(`({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth,button:Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification'))?.textContent})`);
    assert.equal(resumable.overflow,false);assert(resumable.text.includes('Open verification to continue, or return later for an update.'),'A live Didit session keeps the resume guidance');assert.equal(resumable.button,'Continue verification');
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification')).click()`);await delay(250);
    const resumedUrl=await client.evaluate(`({frame:document.querySelector('iframe[title="Identity, selfie and address verification"]')?.src,standalone:document.querySelector('[data-testid="didit-mobile-standalone"]')?.href})`);
    assert(resumedUrl.frame?.startsWith('https://verify.didit.me/'),'The active Didit session opens in the embedded verification view');assert(resumedUrl.standalone?.startsWith('https://verify.didit.me/'),'The active Didit session retains its standalone phone fallback');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),1,'Resuming an active Didit session invokes the provider action once');
    await client.evaluate(`setFixture('pending_verification','embedded','pickup',false,false,false,'manual_review',null,false,true,true)`);await delay(150);
    const expiredSession=await client.evaluate(`({text:document.body.innerText,refreshArgs:globalThis.__refreshArgs,uploadLink:!!Array.from(document.querySelectorAll('a')).find(a=>a.textContent.includes('Open verification and uploads'))})`);
    assert.equal(expiredSession.uploadLink,false,'The deadline still prevents starting or reopening document uploads');assert.equal(expiredSession.refreshArgs[4],true,'An existing Didit session remains eligible for status reconciliation');assert.equal(expiredSession.refreshArgs[5],'closed_window','Post-deadline reconciliation is a bounded recovery check');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`globalThis.fixtureRetryCalls=0;setFixture('confirmed','page','pickup',true,false,false,'rejected',{identity:'rejected',selfie:'rejected',address:'approved'})`);await delay(200);
    const beforeRetry=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verification-retry-before.png',Buffer.from(beforeRetry.data,'base64'));
    await client.evaluate(`{const button=Array.from(document.querySelectorAll('button')).find(b=>b.innerText.includes('Try verification again'));button.focus();button.click()}`);await delay(300);
    const opened=await client.evaluate(`({calls:globalThis.fixtureRetryCalls,src:document.querySelector('iframe[title="Identity, selfie and address verification"]')?.getAttribute('src'),text:document.body.innerText})`);
    assert.equal(opened.calls,1,'Retry invokes the provider action once');assert(opened.src?.startsWith('https://verify.didit.me/'),'Retry opens the embedded verification frame');
    assert.equal(await client.evaluate(`document.activeElement?.textContent`), 'Back to rental', 'Opening the embed focuses its visible back control');
    for(const width of [320,390,540]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:true});
      const escape=await client.evaluate(`(()=>{const link=document.querySelector('a[data-testid="didit-mobile-standalone"]');const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');const rect=link?.getBoundingClientRect();const style=link?getComputedStyle(link):null;const standalone=link?new URL(link.href):null;const embedded=frame?new URL(frame.src):null;link?.focus();return {present:!!link,visible:!!rect&&rect.width>0&&rect.height>0,withinViewport:!!rect&&rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,minHeight:style?parseFloat(style.minHeight):0,tabbable:link?.tabIndex>=0,focusable:document.activeElement===link,keyboardLabel:link?.getAttribute('aria-label'),target:link?.target,rel:link?.rel,referrerPolicy:link?.referrerPolicy,sameSession:!!standalone&&!!embedded&&standalone.origin===embedded.origin&&standalone.pathname===embedded.pathname&&standalone.searchParams.get('token')===embedded.searchParams.get('token')&&!standalone.searchParams.has('sdk_presentation'),visibleText:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth};})()`);
      assert(escape.present&&escape.visible,`Mobile standalone escape is visible at ${width}px`);assert(escape.withinViewport,`Mobile standalone escape stays within viewport at ${width}px`);assert(escape.minHeight>=44,`Mobile standalone escape meets touch target height at ${width}px`);assert(escape.tabbable&&escape.focusable,`Mobile standalone escape is keyboard focusable at ${width}px`);assert.equal(escape.keyboardLabel,'Open Didit verification in a new browser tab');assert.equal(escape.target,'_blank');assert(escape.rel.includes('noopener'));assert.equal(escape.referrerPolicy,'no-referrer');assert(escape.sameSession,'Mobile escape opens the current Didit session without embedded presentation mode');assert(!escape.visibleText.includes('synthetic-test'),'The session URL is not exposed in visible copy');assert(!escape.overflow,`Mobile standalone escape causes no horizontal overflow at ${width}px`);
      const controls=await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="didit-mobile-standalone"]'),bar=link.parentElement,button=bar.querySelector('button').getBoundingClientRect(),action=link.getBoundingClientRect();return {width:button.width,height:button.height,gap:action.left-button.right,right:action.right,label:bar.querySelector('button').textContent,links:bar.querySelectorAll('a').length};})()`);
      assert(controls.width>=44&&controls.height>=44&&controls.label==='Back to rental',`The visible back button meets the touch target at ${width}px`);
      assert(controls.gap>=4&&controls.right<=width&&controls.links===1,'The toolbar fits and exposes one browser fallback');
      const viewportFrame=await client.evaluate(`(()=>{const element=document.querySelector('iframe[title="Identity, selfie and address verification"]'),frame=element.getBoundingClientRect(),style=getComputedStyle(element),ancestors=[];for(let parent=element.parentElement;parent;parent=parent.parentElement){const style=getComputedStyle(parent);if(style.transform!=='none'||style.filter!=='none'||style.contain!=='none'||style.backdropFilter!=='none')ancestors.push([parent.className,style.transform,style.filter,style.contain,style.backdropFilter])}return {top:frame.top,left:frame.left,width:frame.width,height:frame.height,viewportHeight:innerHeight,visualHeight:visualViewport.height,container:getComputedStyle(element.parentElement).height,style:[style.height,style.maxHeight,style.position,style.inset],ancestors};})()`);
      const toolbarBottom = await client.evaluate(`document.querySelector('[data-testid="didit-mobile-standalone"]').parentElement.getBoundingClientRect().bottom`);
      assert(viewportFrame.top>=toolbarBottom-.5&&viewportFrame.left===0&&viewportFrame.width===width&&Math.abs(viewportFrame.top+viewportFrame.height-viewportFrame.viewportHeight)<1,`The Didit frame fills the space below the mobile toolbar without any controls covering the provider page at ${width}px: ${JSON.stringify(viewportFrame)}`);
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    const mobileEscapeShot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verification-mobile-escape.png',Buffer.from(mobileEscapeShot.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    const desktopFallback=await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="didit-mobile-standalone"]');const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');const standalone=link?new URL(link.href):null;const embedded=frame?new URL(frame.src):null;return {visible:!!link&&getComputedStyle(link.parentElement).display!=='none',sameSession:!!standalone&&!!embedded&&standalone.origin===embedded.origin&&standalone.pathname===embedded.pathname&&standalone.searchParams.get('token')===embedded.searchParams.get('token')&&!standalone.searchParams.has('sdk_presentation'),text:document.body.innerText};})()`);
    const quickDesktopEscape = await client.evaluate(`(() => {
      const action = document.querySelector('[data-testid="didit-mobile-standalone"]');
      const frame = document.querySelector('iframe[title="Identity, selfie and address verification"]');
      const actionBox = action?.getBoundingClientRect(), frameBox = frame?.getBoundingClientRect();
      return { visible: !!actionBox && actionBox.height >= 44 && actionBox.top >= 0 && actionBox.bottom <= innerHeight,
        beforeFrame: !!frameBox && actionBox.bottom <= frameBox.top, target: action?.target, referrerPolicy: action?.referrerPolicy };
    })()`);
    assert(quickDesktopEscape.visible && quickDesktopEscape.beforeFrame, `Desktop exposes a touch-sized alternative above the provider frame: ${JSON.stringify(quickDesktopEscape)}`);
    assert.equal(quickDesktopEscape.target, '_blank');
    assert.equal(quickDesktopEscape.referrerPolicy, 'no-referrer');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('a[href^="https://verify.didit.me/"]')].filter(link=>link.getClientRects().length>0).length`), 1, 'Desktop shows one browser fallback link');
    assert(desktopFallback.visible,'Desktop has a visible standalone fallback');assert(desktopFallback.sameSession,'Desktop fallback also opens the active Didit session');assert(!desktopFallback.text.includes('synthetic-test'),'Desktop visible copy does not expose the session URL');
    const afterRetry=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verification-retry-after.png',Buffer.from(afterRetry.data,'base64'));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Back to rental').click()`);
    await delay(40);
    assert.deepEqual(await client.evaluate(`(() => ({
      frame:!!document.querySelector('iframe[title="Identity, selfie and address verification"]'),
      focus:document.activeElement?.textContent,
      calls:globalThis.fixtureRetryCalls
    }))()`),{frame:false,focus:'Try verification again',calls:1},'Back to rental restores keyboard focus without making another verification request');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:820,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`(() => {
      globalThis.fixtureBookingId='slow-didit-frame';
      globalThis.fixtureRetryCalls=0;
      window.originalFrameTimeout=window.setTimeout;
      window.setTimeout=(fn,delay,...args)=>window.originalFrameTimeout(fn,delay===12000?180:delay,...args);
      setFixture('confirmed','page','pickup',true,false,false,'processing');
    })()`);
    await delay(120);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.innerText.includes('Having trouble? Open in browser')`);i++)await delay(30);
    const delayedFrame = await client.evaluate(`(() => {
      const link=document.querySelector('[data-testid="didit-mobile-standalone"]');
      const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');
      const hint=[...document.querySelectorAll('[role=status]')].find(item=>item.textContent.startsWith('Having trouble?'));
      return {usable:!!link&&!!hint&&hint.getBoundingClientRect().bottom<=frame.getBoundingClientRect().top,
        sameSession:!!link&&new URL(link.href).pathname===new URL(frame.src).pathname,
        fits:document.documentElement.scrollWidth===innerWidth,calls:globalThis.fixtureRetryCalls};
    })()`);
    assert.deepEqual(delayedFrame,{usable:true,sameSession:true,fits:true,calls:1},'A blocked Didit frame still offers the existing standalone link without starting another session');
    const retryFrame = `document.querySelector('[data-testid="didit-reload-frame"]')`;
    assert(await client.evaluate(`!!(${retryFrame})`),'A blocked embedded session offers a retry without going to another tab');
    await client.evaluate(`window.previousDiditFrame=document.querySelector('iframe[title="Identity, selfie and address verification"]');(${retryFrame}).focus();(${retryFrame}).click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.querySelector('iframe[title="Identity, selfie and address verification"]')!==window.previousDiditFrame`);i++)await delay(30);
    const reopenedFrame=await client.evaluate(`(() => {const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');return {replaced:!!frame&&frame!==window.previousDiditFrame,sameUrl:frame?.src===window.previousDiditFrame?.src,calls:window.fixtureRetryCalls,focus:document.activeElement?.dataset.testid};})()`);
    assert.deepEqual(reopenedFrame,{replaced:true,sameUrl:true,calls:1,focus:'didit-mobile-standalone'},'Retry reloads the same frame and keeps keyboard focus in verification');
    for(let i=0;i<60&&!await client.evaluate(`!!(${retryFrame})`);i++)await delay(30);
    fs.writeFileSync('/tmp/dbc-didit-slow-frame-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(() => {
      window.setTimeout=window.originalFrameTimeout;
      const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');
      frame.dispatchEvent(new Event('load'));
      const data={type:'didit:layout',data:{contentHeight:640}};
      window.dispatchEvent(new MessageEvent('message',{origin:'https://verify.didit.me',source:window,data}));
      window.dispatchEvent(new MessageEvent('message',{origin:'https://verify.didit.me',source:window.previousDiditFrame?.contentWindow,data}));
      window.dispatchEvent(new MessageEvent('message',{origin:'https://unrelated.invalid',source:frame.contentWindow,data}));
    })()`);
    await delay(80);
    assert.match(await client.evaluate('document.body.innerText'),/Having trouble\?/, 'A bare iframe load and unmatched messages cannot clear recovery');
    await client.evaluate(`(() => {
      const frame=document.querySelector('iframe[title="Identity, selfie and address verification"]');
      const data={type:'didit:layout',data:{contentHeight:640}};
      window.dispatchEvent(new MessageEvent('message',{origin:'https://verify.didit.me',source:frame.contentWindow,data}));
    })()`);
    await delay(80);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Having trouble\?/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Back to rental').click()`);
    await client.evaluate(`setFixture('confirmed','page','pickup',true,false,false,'processing',{identity:'waiting',selfie:'approved',address:'waiting'})`);await delay(150);
    const knownChecks=await client.evaluate('document.body.innerText');assert(knownChecks.includes('Required'),'Provider-reported missing documents stay visible');assert(knownChecks.includes('Continue verification'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});await client.evaluate(`globalThis.fixtureBookingId='synthetic-opening-error';globalThis.fixtureActionError='Uncaught Error: Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.';setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Continue verification')).click()`);await delay(150);
    const safeWindowError=await client.evaluate(`({text:document.body.innerText,href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),retry:document.querySelector('button')?.innerText})`);assert(safeWindowError.text.includes('verification window has closed'));assert.equal(safeWindowError.href,'/account?rental=synthetic-opening-error#chat');assert(!safeWindowError.text.includes('Verification could not open.'));assert(!safeWindowError.retry?.includes('Continue verification'),'a terminal deadline does not offer another doomed attempt');
    await client.evaluate(`globalThis.fixtureActionError=undefined;setFixture('confirmed','page','pickup',true,false,false,'processing')`);await delay(150);
    const recoveredStatus=await client.evaluate(`({text:document.body.innerText,button:!!Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue verification'))})`);assert(recoveredStatus.button,'a newer resumable provider state must restore the retry button after an earlier terminal error');assert(!recoveredStatus.text.includes('verification window has closed'),'an error from the previous status is cleared');
    await client.evaluate(`globalThis.fixtureBookingId='sign-in-needed';globalThis.fixtureActionError='Uncaught Error: Please sign in to verify this booking.';setFixture('confirmed','page','pickup',true,false,false,'required')`);
    await delay(120);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    await delay(120);
    assert.deepEqual(await client.evaluate(`(() => {
      const upload=document.getElementById('verification-upload');
      const recovery=upload.querySelector('[role=alert] a');
      return {text:recovery?.textContent,href:recovery?.getAttribute('href'),anotherAttempt:!!upload.querySelector('button')};
    })()`),{text:'Sign in to continue verification',href:'/account?rental=sign-in-needed&next=verification',anotherAttempt:false});
    await client.evaluate(`globalThis.fixtureInlineSignOut='reject';globalThis.fixtureAccount={token:'wrong-account',me:{email:'other@example.invalid'},loading:false,signOut:async()=>{globalThis.fixtureSignOutCalls=(globalThis.fixtureSignOutCalls??0)+1;if(globalThis.fixtureInlineSignOut==='stall')await new Promise(resolve=>{globalThis.resolveInlineSignOut=resolve});if(globalThis.fixtureInlineSignOut==='reject')throw Error('private fixture detail');return globalThis.fixtureInlineSignOut!=='replaced'}};setFixture('confirmed','page','pickup',true,false,false,'required')`);
    await delay(110);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    await delay(110);
    await client.evaluate(`[...document.querySelectorAll('#verification-upload button')].find(button=>button.textContent==='Switch account').click()`);
    await delay(110);
    assert.equal(await client.evaluate('globalThis.fixtureSignOutCalls'),1);
    assert.match(await client.evaluate('document.body.innerText'),/Couldn’t sign out. Try switching accounts again./);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/private fixture detail/);
    await client.evaluate(`{globalThis.fixtureInlineSignOut='stall';const timeout=window.setTimeout;window.restoreInlineTimeout=()=>{window.setTimeout=timeout};window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===45000?100:ms,...args);document.querySelector('#verification-upload [role=alert] button').click()}`);
    for(let i=0;i<35&&!await client.evaluate(`document.querySelector('#verification-upload [role=alert] button')?.textContent==='Switch account' && globalThis.fixtureSignOutCalls===2`);i++)await delay(35);
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload [role=alert] button')?.disabled`),false,'A hung sign-out returns the inline Switch account control');
    assert.match(await client.evaluate('document.body.innerText'),/Couldn’t sign out. Try switching accounts again./);
    await client.evaluate('window.restoreInlineTimeout();globalThis.resolveInlineSignOut()');
    await delay(110);
    assert.equal(await client.evaluate('location.pathname'),'/','A late sign-out receipt cannot navigate from the timed-out action');
    await client.evaluate(`globalThis.fixtureInlineSignOut='replaced';document.querySelector('#verification-upload [role=alert] button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('Your sign-in changed') || location.pathname !== '/'`).catch(()=>false);i++)await delay(35);
    assert.equal(await client.evaluate('location.pathname'),'/','An inline switch cannot redirect a newer sign-in');
    assert.match(await client.evaluate('document.body.innerText'), /Your sign-in changed/);
    await client.evaluate(`globalThis.fixtureInlineSignOut='success';document.querySelector('#verification-upload [role=alert] button').click()`);
    for(let i=0;i<35&&!await client.evaluate('location.pathname === "/account"').catch(()=>false);i++)await delay(50);
    assert.equal(await client.evaluate('location.pathname + location.search'),'/account?rental=sign-in-needed&next=verification');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let i=0;i<80&&!await client.evaluate('typeof setFixture === "function"').catch(()=>false);i++)await delay(50);
    await client.evaluate(`globalThis.fixtureBookingId='invalid-link-focus';globalThis.fixtureAutoStart=false;globalThis.fixtureActionError=undefined;globalThis.fixtureDelay=true;setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`document.querySelector('#verification-upload button').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter'});
    await delay(100);
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-disabled')`),'true','Opening keeps keyboard focus on the pending action');
    await client.evaluate(`fixtureDelay=false;fixtureResolve({url:'https://example.invalid/verification'})`);await delay(100);
    assert(await client.evaluate(`document.activeElement?.matches('#verification-upload [role="alert"]')`),'An unsafe session URL focuses rental recovery');
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload iframe')`),null);
    fs.writeFileSync('/tmp/dbc-verification-invalid-link-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`globalThis.fixtureBookingId='safe-link-focus';globalThis.fixtureDelay=true;setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`{const button=document.querySelector('#verification-upload button');button.focus();button.click();const other=document.createElement('button');other.id='fixture-other-control';other.textContent='Other control';document.body.append(other);other.focus()}`);
    await client.evaluate(`fixtureDelay=false;fixtureResolve({url:'https://verify.didit.me/session/focus-synthetic'})`);await delay(150);
    assert(await client.evaluate(`document.querySelector('#verification-upload iframe').src.includes('focus-synthetic')`));
    assert.equal(await client.evaluate('document.activeElement?.id'),'fixture-other-control','A successful late response does not move focus after the renter moved away');
    await client.evaluate(`document.querySelector('#fixture-other-control').remove()`);
    await client.evaluate(`document.querySelector('#verification-upload iframe').focus();globalThis.fixturePendingRevision=4;setFixture('confirmed','page','pickup',true,false,false,'processing')`);
    await delay(150);
    assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'Verification is being checked','Provider progress replaces the focused verification form with a readable status heading');
    assert.equal(await client.evaluate(`document.querySelector('#verification-upload')`),null);
    await client.evaluate(`globalThis.fixturePendingRevision=undefined;setFixture('confirmed','page','pickup',true,false,false,'required')`);
    await delay(80);
    await client.evaluate(`{const other=document.createElement('button');other.id='fixture-status-focus';document.body.append(other);other.focus();globalThis.fixturePendingRevision=4;setFixture('confirmed','page','pickup',true,false,false,'processing')}`);
    await delay(80);
    assert.equal(await client.evaluate(`document.activeElement?.id`),'fixture-status-focus','A background verification update leaves unrelated keyboard focus alone');
    await client.evaluate(`document.querySelector('#fixture-status-focus').remove();globalThis.fixturePendingRevision=undefined;`);
    await client.evaluate(`globalThis.fixtureBookingId='missing-provider-case';globalThis.fixtureActionCode='DIDIT_RENTER_CASE_UNAVAILABLE';setFixture('confirmed','page','pickup',true,false,false,'processing')`);
    await delay(120);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('couldn’t find your existing verification')`);i++)await delay(35);
    const missingCase=await client.evaluate(`(()=>{const section=document.querySelector('#verification-upload');return {recovery:section.querySelector('[role=alert]').innerText,href:section.querySelector('[role=alert] a').getAttribute('href'),action:!!section.querySelector('button, iframe')};})()`);
    assert.match(missingCase.recovery,/couldn’t find your existing verification/i);
    assert.doesNotMatch(missingCase.recovery,/private provider details/);
    assert.equal(missingCase.href,'/account?rental=missing-provider-case#chat');
    assert.equal(missingCase.action,false,'A missing bound provider session cannot be replaced by retrying');
    await client.evaluate(`globalThis.fixtureActionCode=undefined`);
    await client.evaluate(`globalThis.fixtureBookingId='retry-limit';globalThis.fixtureActionCode='DIDIT_RETRY_LIMIT';setFixture('confirmed','page','pickup',true,false,false,'rejected')`);
    await delay(120);
    const callsBeforeLimit=await client.evaluate('globalThis.fixtureRetryCalls');
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('no more online retries')`);i++)await delay(35);
    const limited=await client.evaluate(`(()=>{const section=document.querySelector('#verification-upload');return {recovery:section.querySelector('[role=alert]').innerText,href:section.querySelector('[role=alert] a').getAttribute('href'),action:!!section.querySelector('button')};})()`);
    assert.match(limited.recovery,/no more online retries/i);
    assert.equal(limited.href,'/account?rental=retry-limit#chat');
    assert.equal(limited.action,false,'The rejected state no longer advertises retries once the retry limit is reached');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/try the unsuccessful steps again|try again below/i,'The closed retry stops suggesting additional uploads');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),callsBeforeLimit+1);
    await client.evaluate(`globalThis.fixtureActionCode=undefined;globalThis.fixtureBookingId='retry-limit-reload';globalThis.fixtureRetryLimitUntil=Date.now()+1500;globalThis.fixtureAutoStart=true;globalThis.fixtureNote='Your photo ID has expired. Upload a current ID to continue verification.';setFixture('confirmed','page','pickup',true,false,false,'requires_input')`);
    await delay(110);
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload button, #verification-upload iframe')`),false,'The limit is known even after page reload, before another failed request');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),callsBeforeLimit+1,'Autostart cannot consume a blocked retry');
    await client.evaluate(`globalThis.fixtureAutoStart=false;setFixture('confirmed','page','pickup',true,false,false,'requires_input')`);
    for(let i=0;i<55&&!await client.evaluate(`!!document.querySelector('#verification-upload button')`);i++)await delay(35);
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload button')`),true,'The retry control returns after the time window ends without reloading');
    await client.evaluate(`globalThis.fixtureNote=undefined;globalThis.fixtureRetryLimitUntil=undefined`);
    await client.evaluate(`globalThis.fixtureActionCode=undefined`);
    await client.evaluate(`globalThis.fixtureBookingId='unacknowledged-retry';globalThis.fixtureActionCode='DIDIT_RETRY_RESULT_PENDING';setFixture('confirmed','page','pickup',true,false,false,'rejected')`);
    await delay(100);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    await delay(100);
    const alertSelector = '#verification-upload [role="alert"]';
    const statusButton = `document.querySelector('${alertSelector} button')`;
    assert.equal(await client.evaluate(`${statusButton}?.textContent`),'Check verification status');
    assert.equal(await client.evaluate(`document.querySelector('${alertSelector} a')?.getAttribute('href')`),'/account?rental=unacknowledged-retry#chat');
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload > div > button, #verification-upload iframe')`),false,'The direct response protects a retry even before the subscription applies');
    await client.evaluate(`globalThis.fixtureBookingId='newer-provider-result';globalThis.fixtureActionCode='DIDIT_RENTER_STATUS_PENDING';setFixture('confirmed','page','pickup',true,false,false,'processing')`);
    await delay(100);
    await client.evaluate(`document.querySelector('#verification-upload button').click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('checking an updated Didit result')`);i++)await delay(35);
    assert.equal(await client.evaluate(`document.querySelector('${alertSelector} a')?.getAttribute('href')`),'/account?rental=newer-provider-result#chat');
    const openingCount = await client.evaluate('globalThis.fixtureRetryCalls');
    await client.evaluate(`globalThis.fixtureLinkedStatusCalls=[];globalThis.fixtureLinkedStatusResult='stale';${statusButton}.click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('We couldn’t confirm the latest verification status yet')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /We couldn’t confirm the latest verification status yet/);
    assert.deepEqual(await client.evaluate('globalThis.fixtureLinkedStatusCalls'),[{bookingId:'newer-provider-result',accountToken:'fixture-token'}]);
    assert.equal(await client.evaluate(`location.pathname`),'/','A status check stays on the current rental page');
    await client.evaluate(`globalThis.fixtureLinkedStatusResult='updated';${statusButton}.click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('We checked your verification.')`);i++)await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /We checked your verification/);
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),openingCount,'Checking the current status never opens or retries a provider session');
    assert.equal(await client.evaluate(`!!document.querySelector('#verification-upload > div > button, #verification-upload iframe')`),false,'A status response still waits for the booking subscription before showing the upload action');
    for (const width of [320, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      assert(await client.evaluate(`(() => {
        const alert = document.querySelector('${alertSelector}');
        alert.scrollIntoView({block:'center'});
        return alert.scrollWidth <= alert.clientWidth &&
          [...alert.querySelectorAll('button,a')].every(control => control.getBoundingClientRect().height >= 44) &&
          document.documentElement.scrollWidth <= innerWidth;
      })()`),`Verification recovery fits at ${width}px`);
      fs.writeFileSync(`/tmp/dbc-verification-status-recovery-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(`globalThis.fixtureLinkedStatusResult=undefined`);
    await client.evaluate(`{
      globalThis.fixtureBookingId='paid-guest-verification';
      globalThis.fixtureAccount={token:null,loading:false};
      globalThis.fixtureCheckoutSessionId='guest-fixture-paid-session';
      globalThis.fixtureLinkedStatusCalls=[];
      globalThis.fixtureRetryCalls=0;
      globalThis.fixturePaymentTime=Date.now()-1_000;
      globalThis.fixtureActionCode='DIDIT_RENTER_STATUS_PENDING';
      setFixture('pending_verification','page','pickup',true,false,true,'processing');
    }`);
    const guestUpload = "#verification-upload";
    const guestStatus = `${guestUpload} [role="alert"] button`;
    await delay(100);
    await client.evaluate(`document.querySelector('${guestUpload} button').click()`);
    for (let i=0;i<30&&!await client.evaluate(`!!document.querySelector('${guestStatus}')`);i++) await delay(35);
    assert.equal(await client.evaluate(`document.querySelector('${guestStatus}').textContent`),'Check verification status');
    assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('${guestUpload} [role="alert"] a')].map(link=>link.getAttribute('href'))`),['/contact']);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /guest-fixture-paid-session|private provider details/);
    await client.evaluate(`{
      const timeout=window.setTimeout;
      globalThis.restoreGuestTimer=()=>{window.setTimeout=timeout;};
      window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===45000?90:ms,...args);
      globalThis.fixtureStatusStall=true;
      const button=document.querySelector('${guestStatus}');
      button.click();
      button.click();
    }`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('We couldn’t check verification right now')`);i++) await delay(35);
    assert.equal(await client.evaluate(`document.querySelector('${guestStatus}').getAttribute('aria-disabled')`),'false');
    assert.deepEqual(await client.evaluate('globalThis.fixtureLinkedStatusCalls'),[{bookingId:'paid-guest-verification',checkoutSessionId:'guest-fixture-paid-session'}]);
    await client.evaluate(`{
      globalThis.restoreGuestTimer();
      globalThis.fixtureStatusStall=false;
      document.querySelector('${guestStatus}').click();
    }`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('We checked your verification.')`);i++) await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /We checked your verification/);
    await client.evaluate(`globalThis.fixtureResolveStatus({status:'closed'})`);
    assert.match(await client.evaluate('document.body.innerText'), /We checked your verification/);
    assert.equal(await client.evaluate('globalThis.fixtureLinkedStatusCalls.length'),2,'Duplicate clicks share one status request, and the timed-out request can be retried');
    await client.evaluate(`globalThis.fixtureLinkedStatusResult='late_approved';const button=document.querySelector('${guestStatus}');button.focus();button.click()`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('Didit approved after the verification deadline')`);i++) await delay(35);
    assert.match(await client.evaluate('document.body.innerText'), /Contact the team to check the rental before pickup/);
    assert.equal(await client.evaluate(`!!document.querySelector('${guestStatus}')`),false,'A terminal provider outcome removes the status retry');
    assert.equal(await client.evaluate(`document.activeElement?.matches('${guestUpload} [role="alert"]')`),true,'Focus moves to the result when its check button is removed');
    assert.equal(await client.evaluate(`document.querySelector('${guestUpload} [role="alert"] a')?.getAttribute('href')`),'/contact','A guest can still reach support');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),1,'Checking status never opens or retries a provider session');
    assert.equal(await client.evaluate(`!!document.querySelector('${guestUpload} iframe')`),false);
    await client.evaluate(`globalThis.fixtureAccount=undefined;globalThis.fixtureCheckoutSessionId=undefined;globalThis.fixturePaymentTime=undefined;globalThis.fixtureLinkedStatusCalls=[];globalThis.fixtureLinkedStatusResult=undefined`);
    await client.evaluate(`globalThis.fixtureActionCode=undefined`);
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-provider-error';globalThis.fixtureActionError='Sensitive provider response: raw token and document result';setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Continue verification')).click()`);await delay(150);
    const safeProviderError=await client.evaluate('document.body.innerText');assert(safeProviderError.includes('No new payment was taken.'));assert(!safeProviderError.includes('raw token'),'unknown provider response stays hidden from the renter');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-protected-source';globalThis.fixtureActionError='This verification protects linked rentals. Contact the team before replacing its session.';setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Continue verification')).click()`);await delay(150);
    const protectedSource=await client.evaluate(`({text:document.body.innerText,retry:!!Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Try again')),chat:document.querySelector('a[href*="#chat"]')?.getAttribute('href')})`);assert(protectedSource.text.includes('linked to another rental'));assert(!protectedSource.retry,'a linked-source hold does not suggest a retry that cannot succeed');assert.equal(protectedSource.chat,'/account?rental=synthetic-protected-source#chat');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-uncertain-session';globalThis.fixtureActionError='Your verification is being checked by the team. Please contact us in your rental conversation if you need help.';setFixture('confirmed','page','pickup',true,false,false,'required')`);await delay(150);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Continue verification')).click()`);await delay(150);
    const uncertain=await client.evaluate(`({text:document.body.innerText,retry:!!Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Check again')),chat:document.querySelector('a[href*="#chat"]')?.getAttribute('href')})`);assert(uncertain.text.includes('Your verification is being checked.'));assert(uncertain.retry,'a recovered provider session can be checked again even without a status change');assert.equal(uncertain.chat,'/account?rental=synthetic-uncertain-session#chat');
    await client.evaluate(`globalThis.fixtureActionError=undefined;Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Check again')).click()`);await delay(150);
    assert(await client.evaluate(`!!document.querySelector('iframe[title="Identity, selfie and address verification"]')`),'checking again opens the recovered provider session');
    await client.evaluate(`globalThis.fixtureBookingId='synthetic-stalled-session';globalThis.fixtureDelay=true;setFixture('confirmed','page','pickup',true,false,false,'required')`);
    await delay(150);
    await client.evaluate(`(() => {
      const originalSetTimeout = window.setTimeout;
      window.setTimeout = (callback, ms, ...args) => originalSetTimeout(callback, ms === 45000 ? 70 : ms, ...args);
      Array.from(document.querySelectorAll('button')).find(button=>button.innerText.includes('Continue verification')).click();
      window.setTimeout = originalSetTimeout;
    })()`);
    await delay(200);
    const stalled = await client.evaluate(`({message:document.querySelector('[role=alert]')?.innerText,retry:[...document.querySelectorAll('button')].some(button=>button.innerText==='Check again'&&!button.disabled)})`);
    assert.match(stalled.message,/Your verification is being checked/);
    assert(stalled.retry,'A stalled verification action exposes recovery without a reload');
    await client.evaluate(`globalThis.fixtureStalledResolve=globalThis.fixtureResolve;globalThis.fixtureDelay=false;globalThis.fixtureActionResult={url:'https://verify.didit.me/session/recovered-after-stall'};Array.from(document.querySelectorAll('button')).find(button=>button.innerText==='Check again').click()`);
    await delay(150);
    await client.evaluate(`globalThis.fixtureStalledResolve({url:'https://verify.didit.me/session/stale-after-stall'});globalThis.fixtureActionResult=undefined`);
    await delay(150);
    assert.match(await client.evaluate(`document.querySelector('iframe[title="Identity, selfie and address verification"]')?.src`),/recovered-after-stall/,'A late response cannot replace the verification session recovered by the renter');
    for(const width of [320,390,640,1440]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await client.evaluate(`setFixture('confirmed','page','pickup',true,true,false,'required',null,false)`);await delay(150);
      const pending=await client.evaluate(`({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth})`);assert(!pending.overflow);assert(pending.text.includes('Your documents are approved.'),'A directly approved rental does not wait for the archive used for future reuse');assert(pending.text.includes('Your identity and address checks are complete.'));assert(pending.text.includes('Identity and address verified'));assert(!pending.text.includes('Required'),'An approved provider result does not ask for documents again when storage is unconfirmed');assert(!pending.text.includes('Verification could not be completed'));
      const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-verification-archive-pending-${width}.png`,Buffer.from(image.data,'base64'));
    }
    await client.evaluate(`globalThis.fixtureBookingId='later-handover-retry';globalThis.fixtureLaterHandoverError=true;setFixture('active','page','pickup',true,true,true)`);
    await delay(100);
    assert.match(await client.evaluate('document.body.innerText'), /couldn’t check verification for your later handover/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /private handover diagnostic/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent==='Retry handover check').click()`);
    await delay(100);
    assert.match(await client.evaluate('document.body.innerText'), /Later pickup needs verification/i);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /Retry handover check/);
    await client.evaluate(`globalThis.fixtureLaterHandoverError=false;globalThis.fixtureBookingId='later-handover-stalled';globalThis.fixtureStalledHandoverReads=99;window.realHandoverTimeout=window.setTimeout;window.setTimeout=(fn,delay,...args)=>window.realHandoverTimeout(fn,delay===15000?200:delay,...args);setFixture('active','page','pickup',true,true,true)`);
    const retryHandover = `[...document.querySelectorAll('button')].find(item=>item.textContent==='Retry handover check')`;
    for(let i=0;i<50&&!await client.evaluate(`!!(${retryHandover})`);i++)await delay(35);
    assert(await client.evaluate(`!!(${retryHandover})`), 'A hung handover read offers a retry');
    await client.evaluate(`(() => {const button=${retryHandover};button.focus();button.click()})()`);
    assert.match(await client.evaluate('document.body.innerText'), /Checking verification for your later handover/);
    assert.equal(await client.evaluate(`document.activeElement?.textContent`),'Checking…','Focus stays on the handover retry control while the check runs');
    for(let i=0;i<50&&!await client.evaluate(`!!(${retryHandover})`);i++)await delay(35);
    const actionsBeforeHandoverRetry = await client.evaluate('globalThis.fixtureRetryCalls');
    await client.evaluate(`globalThis.fixtureStalledHandoverReads=globalThis.fixtureLastHandoverRead;(${retryHandover}).click();window.setTimeout=window.realHandoverTimeout;`);
    await delay(100);
    assert.match(await client.evaluate('document.body.innerText'), /Later pickup needs verification/i);
    assert.equal(await client.evaluate(`document.activeElement?.matches('[aria-label="Rental verification"] h2[tabindex="-1"]')`),true,'The recovered handover status receives focus');
    assert.equal(await client.evaluate('globalThis.fixtureRetryCalls'),actionsBeforeHandoverRetry,'Checking the status does not start a provider session');
    console.log('PASS verification UI at 320px, 390px, 540px, 640px and 1440px: help, payment gate, status recovery, handover and embed toolbar; synthetic data only.');
  }finally{if(client)client.close();if(chrome.exitCode===null){const exited=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await exited}server.close();await delay(500);await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200})}
})().catch(error=>{console.error(error);process.exitCode=1});
