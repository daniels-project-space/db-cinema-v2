const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const build = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {RentalInbox} from './src/components/admin/RentalInbox';createRoot(document.getElementById('root')).render(<RentalInbox token="synthetic-admin"/>);`, resolveDir: process.cwd(), loader: "jsx" }, bundle: true, write: false, loader: { ".css": "local-css" }, outfile: "/tmp/dbc-gmail-triage-fixture.js", plugins: [{ name: "fixture", setup(build) {
    build.onResolve({ filter: /(_generated\/api|^convex\/react$|\/RentalKit$|\/RentalOrderTools$|\/AccountDocuments$|\/DroneLicence$|\/RestrictedIdentityAlertFailures$|\/PossibleRestrictedIdentityMatch$|\/ChatAttachmentPreview$|\/RentalAdditionApproval$|\/RentalPricePanel$|\/SavedCardCharges$|\/ChatIdentity$|\/RentalCreditOffer$|\/BookingReview$|\/RentalExtensionPanel$|\/RentalVerificationSummary$|\/RentalDeliveryQuoteApproval$|\/AttachmentAdminControls$|\/RentalSwapApproval$|\/HumanHandoffOffer$|\/GafferExtensionOfferCard$|chatImageCopy$)/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: process.cwd(), contents: args.path.endsWith("_generated/api") ? `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,name)=>String(group)+'.'+String(name)})});export const api=refs;` : args.path === "convex/react" ? `import {useEffect,useState} from 'react';
const thread={_id:'email-fixture',email:'renter@example.com',name:'Renter Example',subject:'Rental question',lastText:'Hello',updatedAt:1,lastAt:1,unreadOwner:0,status:'open',accountId:'account-1',rentalConversation:{accountId:'account-1',bookingId:'booking-1'}};
const convexClient={query:async ref=>{throw Error('Unexpected paginated query '+ref)}};
export const useConvex=()=>convexClient;
export const useQueries=requests=>{const [key,request]=Object.entries(requests)[0]??[];const value=useQuery(request?.query,request?.args??'skip');return key?{[key]:value}:{}};export const useQuery=(ref,args)=>{const [revision,setRevision]=useState(0);useEffect(()=>{const f=()=>setRevision(x=>x+1);window.addEventListener('fixture-update',f);return()=>window.removeEventListener('fixture-update',f)},[]);if(args==='skip')return undefined;return ref==='gmailConnection.status'?{authorized:true,oauthConfigured:true,connected:!window.__fixtureDisconnected,email:'new+business@example.test',inboundSyncConfigured:true,lastSyncError:window.__fixtureSyncError}:ref==='gmailConnection.inboundTriage'?{authorized:true,mailbox:'new+business@example.test',items:window.__inboundReviewed?[]:[{messageId:'incoming-1',threadId:'thread-123',reason:'invalid_sender',createdAt:100},{messageId:'report-1',threadId:'report-thread',reason:'delivery_status_report',createdAt:200}]}:ref==='gmailConnection.sentTriage'?{authorized:true,mailbox:'new+business@example.test',replayGap:!window.__gapRetried,items:window.__retried?[]:[{messageId:'msg-123',reason:'Reply has no matched parent',stagedAt:100}]}:ref==='emailInbox.adminInbox'?{authorized:true,items:[thread],replyConfigured:false,outboundTransport:window.__fixtureOutboundGmail?'gmail':'resend',outboundSenderAddress:'info@dbcinemarentals.com',inboundForwardingAddress:'a-very-long-forwarding-address-for-db-cinema@example.test'}:ref==='emailInbox.adminThread'?{authorized:true,thread,messages:[{_id:'message-1',direction:'out',text:'Imported email reply',state:'sent',at:100}],replyConfigured:true,rentalConversation:thread.rentalConversation}:ref==='rentalChat.unreadTotals'?0:ref==='rentalChat.unreadBreakdown'?{}:ref==='adminNotifications.latest'?[]:null};
export const usePaginatedQuery=(ref,args)=>({results:args==='skip'?[]:ref==='emailInbox.adminInboxPage'?[thread]:[],status:'Exhausted',loadMore:()=>{}});
export function usePaginatedQuery_experimental({query,args}) {
  try {
    const page=usePaginatedQuery(query,args);
    const loading=page.status==="LoadingFirstPage"||page.status==="LoadingMore";
    return {data:page.results,status:loading?"pending":"success",canLoadMore:page.status==="CanLoadMore",loadMore:page.loadMore};
  } catch(error) {
    return {data:[],status:"error",canLoadMore:false,loadMore:()=>{},error};
  }
}
export const useMutation=ref=>async(args)=>{if(ref==='gmailConnection.disconnect'){window.__disconnectArgs=args;window.__fixtureDisconnected=true;window.dispatchEvent(new Event('fixture-update'));return {revoked:true}}if(ref==='emailInbox.sendOwnerReply'){window.__emailReplyCalls??=[];window.__emailReplyCalls.push(args);if(window.__emailRecipientChanged)return {ok:false,recipientChanged:true};if(!args.separateFromChatRequestId)throw Object.assign(new Error('Cross-channel review'),{data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'chat',requestId:'chat-request-fixture'}});return {ok:true}}if(ref==='gmailConnection.markInboundReviewed'){window.__inboundArgs=args;window.__inboundReviewed=true;window.dispatchEvent(new Event('fixture-update'));return true}if(ref==='gmailConnection.retrySentReplay'){window.__gapCalls.push(args);window.__gapRetried=true;window.dispatchEvent(new Event('fixture-update'));return true}if(ref==='gmailConnection.retrySentTriage'||ref==='gmailConnection.dismissSentTriage'){(ref==='gmailConnection.retrySentTriage'?window.__retryCalls:window.__dismissCalls).push(args);window.__retried=true;window.dispatchEvent(new Event('fixture-update'));return true}return {ok:true}};export const useAction=useMutation;` : `export const RentalKit=()=>null,RentalOrderTools=()=>null,AccountDocuments=()=>null,AdminDroneLicence=()=>null,RestrictedIdentityAlertFailures=()=>null,PossibleRestrictedIdentityMatch=()=>null,ChatAttachmentPreview=()=>null,RentalAdditionApproval=()=>null,RentalAdditionApprovalCard=()=>null,useRentalAdditionRead=()=>({}),RentalPricePanel=()=>null,SavedCardCharges=()=>null,ChatAvatar=()=>null,GafferIcon=()=>null,RentalCreditOffer=()=>null,BookingReview=()=>null,RentalExtensionPanel=()=>null,RentalVerificationSummary=()=>null,RentalDeliveryQuoteApproval=()=>null,AttachmentAdminControls=()=>null,RentalSwapApproval=()=>null,HumanHandoffOffer=()=>null,GafferExtensionOfferCard=()=>null,createCleanChatImage=async()=>null;` }));
  }}], banner: { js: "var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};" } });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((req, res) => { if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(build.outputFiles.find(file => file.path.endsWith(".js")).text); } if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css + (build.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "")); } res.setHeader("content-type", "text/html"); res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white;--management-site-header-height:61px"><div data-management-screen="messages"><div id="root"></div></div><script>window.__retryCalls=[];window.__dismissCalls=[];window.__gapCalls=[];window.__retried=false;window.__gapRetried=false;window.confirm=()=>true;</script><script src="/bundle.js"></script>'); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-sent-triage-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${temporary}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 300; attempt++) { try { const candidate = fs.readFileSync(`${temporary}/DevToolsActivePort`, "utf8").split("\n")[0]; if (/^\d+$/.test(candidate)) { port = candidate; break; } } catch {} if (chrome.exitCode !== null) break; await wait(100); }
    assert(port, `Temporary Chrome did not open its debugging port (exit ${chrome.exitCode})`); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); const errors=[]; client.on(event => { if (event.method === "Runtime.exceptionThrown") errors.push(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text); }); await client.cmd("Runtime.enable"); await client.cmd("Page.enable");
    for (const width of [320, 390, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt=0; attempt<100 && !await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Email')`); attempt++) await wait(100);
      assert(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Email')`), `Inbox did not load: ${JSON.stringify({errors, body:await client.evaluate('document.body.innerText')})}`);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Email').click()`); await wait(200);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Review queue').click()`); await wait(100);
      for (let attempt=0; attempt<100 && !await client.evaluate(`!!document.querySelector('details[aria-label="Email routing status"]')`); attempt++) await wait(50);
      const settings = await client.evaluate(`(()=>{const panel=document.querySelector('details[aria-label="Email routing status"]');return {present:!!panel,open:panel?.open,text:panel?.innerText,body:document.body.innerText,visibleConnect:[...document.querySelectorAll('button')].filter(button=>/^(?:Re)?connect Gmail$/i.test(button.textContent.trim()) && button.checkVisibility({contentVisibilityAuto:true}) && ![...document.querySelectorAll('details:not([open])')].some(element=>element.contains(button) && !element.querySelector('summary')?.contains(button))).length,inside:!!panel?.querySelector('[data-testid="email-mailbox-connection"]')}})()`);
      assert(settings.present && !settings.open && /Sync needs setup/.test(settings.text), `${JSON.stringify(settings)}; browser errors: ${JSON.stringify(errors)}`);
      assert.equal(settings.visibleConnect, 0, 'Connection controls stay inside collapsed Email settings');
      assert(settings.inside, 'One Email settings panel owns mailbox connection and reply routing');
      fs.writeFileSync(`/tmp/dbc-email-settings-collapsed-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`window.__fixtureSyncError='Gmail API resource unavailable (404: mailbox profile). fixture-provider-detail';window.dispatchEvent(new Event('fixture-update'))`); await wait(60);
      const currentWarning = await client.evaluate(`(()=>{const summary=document.querySelector('details[aria-label="Email routing status"] > summary').innerText;const warnings=[...document.querySelectorAll('[role="alert"]')].map(node=>node.innerText).filter(text=>text.includes('Reconnect business Gmail'));return {summary,warnings}})()`);
      assert.match(currentWarning.summary,/Sync needs attention/i,'The routing summary points to the current sync failure');
      assert.equal(currentWarning.warnings.length,1,'One current Gmail sync warning is shown with the reconnect action');
      await client.evaluate(`document.querySelector('details[aria-label="Email routing status"] > summary').click()`); await wait(100);
      const expandedSettings=await client.evaluate(`(()=>{const dialog=document.querySelector('[data-testid="admin-review-queue-dialog"]'),panel=document.querySelector('details[aria-label="Email routing status"]');return{open:!!panel?.open,mailbox:!!panel?.querySelector('[data-testid="email-mailbox-connection"]'),settingsConnect:[...panel?.querySelectorAll('button')??[]].filter(button=>/^(?:Re)?connect Gmail$/i.test(button.textContent.trim())&&button.checkVisibility({contentVisibilityAuto:true})).length,recoveryButtons:dialog?.querySelectorAll('[data-testid="gmail-reconnect-button"]').length??0}})()`);
      assert(expandedSettings.open&&expandedSettings.mailbox&&expandedSettings.settingsConnect===0&&expandedSettings.recoveryButtons===1,`${width}px one sync alert owns the reconnect action; settings do not duplicate it: ${JSON.stringify(expandedSettings)}`);
      assert.match(currentWarning.warnings[0],/Check access to the business mailbox/);
      assert.doesNotMatch(currentWarning.warnings[0],/fixture-provider-detail/);
      fs.writeFileSync(`/tmp/dbc-email-settings-sync-paused-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelector('[data-testid="email-mailbox-connection"]').querySelectorAll('button')].find(button=>button.textContent==='Disconnect Gmail').click()`); await wait(100);
      assert.deepEqual(await client.evaluate('window.__disconnectArgs'),{token:'synthetic-admin'});
      assert.match(await client.evaluate('document.body.innerText'),/Business Gmail disconnected/);
      await client.evaluate(`window.__fixtureDisconnected=false;window.__fixtureSyncError=undefined;window.dispatchEvent(new Event('fixture-update'))`); await wait(60);
      await client.evaluate(`[...document.querySelectorAll('summary')].find(node=>node.textContent.includes('Incoming emails to review')).click()`); await wait(100);
      const incoming = await client.evaluate(`(()=>{const panel=[...document.querySelectorAll('details')].find(node=>node.textContent.includes('Incoming emails to review'));return {text:panel.innerText,url:panel.querySelector('a')?.href,urls:[...panel.querySelectorAll('a')].map(link=>link.href),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert.match(incoming.text,/Sender needs checking/); assert.match(incoming.url,/mail\.google\.com.*#all\/thread-123$/); assert(!incoming.overflow);
      assert.match(incoming.text, /Delivery report needs checking/);
      assert.match(incoming.urls[1], /mail\.google\.com.*#all\/report-thread$/);
      fs.writeFileSync(`/tmp/dbc-gmail-inbound-review-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.textContent==='Mark checked (no reply)').click()`); await wait(100);
      assert.deepEqual(await client.evaluate('window.__inboundArgs'), {token:'synthetic-admin',mailbox:'new+business@example.test',messageId:'incoming-1'});
      const expanded = await client.evaluate(`(()=>{const panel=document.querySelector('details[aria-label="Email routing status"]'); const code=panel.querySelector('code');const copy=[...panel.querySelectorAll('button')].find(node=>node.textContent==='Copy');return {text:panel.innerText,address:code?.textContent,addressFits:code.scrollWidth<=code.clientWidth,copy:!!copy,overflow:document.documentElement.scrollWidth>innerWidth,links:[...panel.querySelectorAll('a')].map(node=>node.href)}})()`);
      assert.match(expanded.text,/Gaffer reply route needs setup/); assert.match(expanded.text,/Forwarding is not verified automatically/); assert.equal(expanded.address,'a-very-long-forwarding-address-for-db-cinema@example.test'); assert(expanded.copy&&expanded.addressFits&&!expanded.overflow,JSON.stringify(expanded)); assert(expanded.links.every(url=>url.startsWith('https://mail.google.com/')));
      const outgoing = () => client.evaluate(`document.querySelector('[aria-label="Outgoing email"]')?.innerText`);
      assert.match(await outgoing(), /Resend[\s\S]*info@dbcinemarentals\.com/);
      await client.evaluate(`window.__fixtureOutboundGmail=true;window.dispatchEvent(new Event('fixture-update'))`); await wait(60);
      assert.match(await outgoing(), /Gmail[\s\S]*info@dbcinemarentals\.com/);
      await client.evaluate(`window.__fixtureOutboundGmail=false;window.dispatchEvent(new Event('fixture-update'))`); await wait(60);
      fs.writeFileSync(`/tmp/dbc-email-settings-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied')}}});[...document.querySelector('details[aria-label="Email routing status"]').querySelectorAll('button')].find(node=>node.textContent==='Copy').click()`); await wait(100);
      assert(await client.evaluate(`document.querySelector('details[aria-label="Email routing status"]').innerText.includes('Copy manually')`));
      await client.evaluate(`document.querySelector('details[aria-label="Email routing status"] > summary').click()`); await wait(100);
      await client.evaluate(`[...document.querySelectorAll('summary')].find(node=>node.textContent.includes('Email history needs attention')).click()`); await wait(150);
      const triage = await client.evaluate(`(()=>{const details=[...document.querySelectorAll('details')].find(node=>node.textContent.includes('Email history needs attention'));const link=details?.querySelector('a');return {text:details?.innerText,url:link?.href,overflow:document.documentElement.scrollWidth>innerWidth,box:details?.getBoundingClientRect().width}})()`);
      assert.match(triage.text,/Reply has no matched parent/); assert.match(triage.url,/authuser=new%2Bbusiness%40example\.test#all\/msg-123/); assert(!triage.overflow && triage.box > 0, JSON.stringify(triage));
      assert.match(triage.text,/Some sent history could not be checked/);
      fs.writeFileSync(`/tmp/dbc-gmail-replay-gap-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.textContent==='Retry history check').click()`); await wait(100);
      assert.deepEqual(await client.evaluate('window.__gapCalls'), [{token:'synthetic-admin',mailbox:'new+business@example.test'}]);
      fs.writeFileSync(`/tmp/dbc-gmail-triage-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.textContent==='Remove from queue').click()`); await wait(200);
      assert.deepEqual(await client.evaluate('window.__dismissCalls'), [{token:'synthetic-admin',mailbox:'new+business@example.test',messageId:'msg-123'}]);
      await client.evaluate(`window.__retried=false;window.dispatchEvent(new Event('fixture-update'))`); await wait(200);
      await client.evaluate(`[...document.querySelectorAll('summary')].find(node=>node.textContent.includes('Email history needs attention')).click()`); await wait(100);
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.textContent==='Retry matching').click()`); await wait(200);
      assert.deepEqual(await client.evaluate('window.__retryCalls'), [{token:'synthetic-admin',mailbox:'new+business@example.test',messageId:'msg-123'}]);
      assert.equal(await client.evaluate(`document.body.textContent.includes('Email history needs attention')`), false);
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.getAttribute('aria-label')==='Close review queue').click()`); await wait(100);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`); await wait(200);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(node=>node.innerText.includes('Renter Example')&&node.innerText.includes('Rental question'))`), true, `Email search returns the matching thread: ${await client.evaluate('document.body.innerText')}`);
      await client.evaluate(`[...document.querySelectorAll('button')].find(node=>node.innerText.includes('Renter Example')&&node.innerText.includes('Rental question')).click()`); await wait(200);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Email conversation"]')`), true, 'Selecting an email opens its conversation history');
      assert.equal(await client.evaluate(`document.body.textContent.includes('Imported email reply')`), true);
      await client.evaluate(`window.__emailReplyCalls=[];(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Please check this');input.dispatchEvent(new Event('input',{bubbles:true}))})()`); await wait(50);
      await client.evaluate(`document.querySelector('#email-owner-reply').form.requestSubmit()`); await wait(80);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="email-cross-channel-confirmation"]')`),true,'A pending chat requires an explicit separate-email decision');
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').form.querySelector('[type=submit]').disabled`),true,'The ordinary submit is disabled while review is needed');
      const callsBeforeKeepingDraft=await client.evaluate('window.__emailReplyCalls.length');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="email-cross-channel-confirmation"] button:last-child').textContent`),'Keep draft without sending');
      await client.evaluate(`document.querySelector('[data-testid="email-cross-channel-confirmation"] button:last-child').click()`); await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`),'Please check this','Keeping the draft does not discard its text');
      assert.equal(await client.evaluate('window.__emailReplyCalls.length'),callsBeforeKeepingDraft,'Keeping the draft does not initiate another email');
      await client.evaluate(`(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Edited reply');input.dispatchEvent(new Event('input',{bubbles:true}))})()`); await wait(50);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="email-cross-channel-confirmation"]')`),false,'Editing the reply invalidates the earlier confirmation');
      await client.evaluate(`document.querySelector('#email-owner-reply').form.requestSubmit()`); await wait(80);
      await client.evaluate(`document.querySelector('[data-testid="email-cross-channel-confirmation"] button').click()`); await wait(80);
      assert.equal(await client.evaluate(`window.__emailReplyCalls.at(-1)?.separateFromChatRequestId`),'chat-request-fixture','The explicit send names the competing chat attempt');
      assert.equal(await client.evaluate(`window.__emailReplyCalls.length`),3,'No second email is dispatched without a separate click');
      await client.evaluate(`window.__emailRecipientChanged=true;(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Keep this saved');input.dispatchEvent(new Event('input',{bubbles:true}))})()`); await wait(50);
      await client.evaluate(`document.querySelector('#email-owner-reply').form.requestSubmit()`); await wait(80);
      assert.match(await client.evaluate('document.body.innerText'), /The verified email changed\. Refresh the conversation before sending\./);
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`), 'Keep this saved');
      assert.equal(await client.evaluate(`window.__emailReplyCalls.length`), 4, 'Address conflicts do not automatically submit the saved draft again');
      fs.writeFileSync(`/tmp/dbc-gmail-history-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    assert.deepEqual(errors, []); console.log('Gmail triage and linked email history browser fixture passed at 320, 390, and 1280px');
  } finally { if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(300);await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
})().catch(error => { console.error(error); process.exitCode=1; });
