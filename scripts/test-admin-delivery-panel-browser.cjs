const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'),esbuild=require('esbuild'),postcss=require('postcss');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{RentalDeliveryQuotePanel}from'./src/components/admin/RentalDeliveryQuotePanel';const root=createRoot(document.getElementById('root'));window.showBooking=(id,address)=>root.render(<RentalDeliveryQuotePanel token="admin-token" booking={{_id:id,accountId:'account-test',status:'confirmed',idVerifyStatus:'verified',fulfilment:window.fixtureCollection?'delivery':'pickup',deliveryLegs:window.fixtureCollection?'one_way':undefined,address,pickupTime:'09:00',returnTime:'18:00',lineItems:[{listingId:'listing-test',title:'Camera',start:window.fixtureBadClock?Date.UTC(2027,2,28):2030000000000,end:window.fixtureBadClock?Date.UTC(2027,2,29):2030000086400,qty:1,pickupTime:window.fixtureBadClock?'01:30':'09:00',returnTime:'18:00'}]}}/>);window.showBooking('booking-test','1 Test Street, London SW1A 1AA');`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQuery=(ref,args)=>ref==='deliveryInvoice.adminReceiptReview'?(window.fixtureInvoiceReadFailure&&!args.readAttempt?Error('private receipt error'):(window.fixtureInvoiceReviews||[])):(window.fixtureQuoteReadStall&&!args.readAttempt?undefined:({authorized:true,serverNow:window.fixtureQuoteServerNow,lastClosedStatus:window.fixtureClosedStatus,collectionQuotesEnabled:!!window.fixtureCollection,quotes:window.fixtureQuote?[window.fixtureQuote]:[],deliveryRequest:window.fixtureDeliveryRequest}));export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useMutation=ref=>async args=>{window.calls.push({ref,args});if(window.fixtureInvoiceRetry==='lost')throw Error('Network error');return window.fixtureInvoiceRetry==='unknown'?{queued:false}:{queued:true}};export const useAction=ref=>async args=>{window.calls.push({ref,args});if(window.failQuote){window.failQuote=false;throw Error('Network error')}if(window.deferQuote)return new Promise(resolve=>window.finishQuote=resolve);if(ref==='rentalDelivery.cancelQuote')return window.fixtureMissingCancellation?{}:{ok:true};return {amountPence:1200,status:window.fixtureReturnStatus||'awaiting_acceptance'}};`:args.path==='@cvx/_generated/api'?`const group=x=>new Proxy({},{get:(_,y)=>x+'.'+String(y)});export const api=new Proxy({},{get:(_,x)=>group(String(x))});`:`export const formatGbp=n=>'£'+Number(n).toFixed(2);`}))}}]});
 const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}if(request.url==='/style.css'){response.setHeader('content-type','text/css');return response.end(css.css)}response.setHeader('content-type','text/html');response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#101113;color:white;font:14px Arial"><main style="max-width:400px"><div id="root"></div></main><script>window.calls=[]</script><script src="/bundle.js"></script>`)});
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-admin-delivery-')),chrome=spawn(process.env.DBC_CHROME_PATH||'/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${directory}`],{stdio:'ignore'});let client;
 try{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100&&!port;attempt++){try{port=fs.readFileSync(path.join(directory,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');
  if(process.env.DBC_ADMIN_DELIVERY_READ_ONLY==='1'){
   await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const schedule=window.setTimeout;window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);window.fixtureQuoteReadStall=true;window.fixtureInvoiceReadFailure=true;`});
   for(const width of [320,1280]){
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<600});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?width=${width}`});
    const button=text=>`[...document.querySelectorAll('button')].find(button=>button.textContent===${JSON.stringify(text)})`;
    for(let i=0;i<80&&!await client.evaluate(`!!(${button('Retry quote status')})`);i++)await wait(30);
    assert(await client.evaluate(`!!(${button('Retry quote status')}) && !!(${button('Retry invoice status')})`),'Both reads expose independent recovery');
    assert(!await client.evaluate(`!!(${button('Quote delivery')})`),'Quote creation stays unavailable until the quote read succeeds');
    await client.evaluate(`(${button('Retry invoice status')}).click()`);
    for(let i=0;i<80&&await client.evaluate(`!!(${button('Retry invoice status')})`);i++)await wait(30);
    assert(await client.evaluate(`!!(${button('Retry quote status')})`),'Invoice retry leaves the quote read untouched');
    await client.evaluate(`(${button('Retry quote status')}).click()`);
    for(let i=0;i<80&&!await client.evaluate(`!!(${button('Quote delivery')})`);i++)await wait(30);
    assert(await client.evaluate(`!!(${button('Quote delivery')}) && window.calls.length===0`),'Read-only recovery restores the quote control without mutations');
   }
   const buttonExists=label=>`[...document.querySelectorAll('button')].some(button=>button.textContent===${JSON.stringify(label)})`;
   await client.evaluate(`window.fixtureQuoteReadStall=false;window.fixtureInvoiceReadFailure=false;window.fixtureQuoteServerNow=Date.now();window.fixtureQuote={_id:'offer',status:'awaiting_acceptance',deliveryLegs:'one_way',amountPence:1200,expiresAt:window.fixtureQuoteServerNow+500};window.showBooking('offer-expiry','1 Test Street')`);
   for(let i=0;i<60&&!await client.evaluate(`document.body.innerText.includes('Awaiting renter acceptance')`);i++)await wait(25);
   assert(await client.evaluate(`document.body.innerText.includes('Awaiting renter acceptance') && !(${buttonExists('Quote delivery')})`));
   for(let i=0;i<80&&!await client.evaluate(buttonExists('Quote delivery'));i++)await wait(25);
   assert(await client.evaluate(`${buttonExists('Quote delivery')} && !document.body.innerText.includes('Awaiting renter acceptance') && window.calls.length===0`),'Expired unaccepted quote stops blocking fresh quotes without reload or writes');
   assert.match(await client.evaluate('document.body.innerText'),/Previous delivery quote expired/);
   await client.evaluate(`window.fixtureQuote={...window.fixtureQuote,status:'checkout_open',acceptedAt:window.fixtureQuoteServerNow-1000,expiresAt:window.fixtureQuoteServerNow-500};window.showBooking('accepted-offer','1 Test Street')`);
   for(let i=0;i<60&&!await client.evaluate(`document.body.innerText.includes('Awaiting payment')`);i++)await wait(25);
   assert(await client.evaluate(`document.body.innerText.includes('Awaiting payment') && !(${buttonExists('Quote delivery')})`),'An accepted link still requires payment reconciliation');
   await client.evaluate(`window.fixtureQuote={...window.fixtureQuote,checkoutExpiresAt:window.fixtureQuoteServerNow-500,paymentCheckAvailable:true};window.fixtureReturnStatus='failed';window.showBooking('elapsed-payment','1 Test Street')`);
   for(let i=0;i<60&&!await client.evaluate(buttonExists('Check and update delivery payment'));i++)await wait(25);
   assert(await client.evaluate(`${buttonExists('Check and update delivery payment')} && !(${buttonExists('Quote delivery')}) && !(${buttonExists('Cancel delivery quote')})`),'An elapsed accepted payment offers reconciliation before a replacement quote');
   for(const width of [320,1280]){
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<600});
    assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('button')].find(button=>button.textContent==='Check and update delivery payment').getBoundingClientRect().height >= 44`));
    fs.writeFileSync(`/tmp/dbc-admin-delivery-elapsed-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   }
   await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check and update delivery payment').click()`);
   for(let i=0;i<60&&!await client.evaluate(`document.body.innerText.includes('Payment failed.')`);i++)await wait(25);
   assert.equal(await client.evaluate('window.calls.at(-1).ref'),'rentalDelivery.recoverQuotePayment');
   await client.evaluate(`window.fixtureQuote=null;window.fixtureClosedStatus='failed';window.showBooking('closed-payment','1 Test Street')`);
   for(let i=0;i<60&&!await client.evaluate(buttonExists('Quote delivery'));i++)await wait(25);
   assert(await client.evaluate(`${buttonExists('Quote delivery')} && document.body.innerText.includes('Previous delivery payment failed.')`),'Reopening the rental still explains the verified failure and allows a new quote');
   await client.evaluate(`window.fixtureCollection=true;window.fixtureDeliveryRequest={status:'approved',requestedDeliveryLegs:'collection_only'};window.showBooking('collection-quote','1 Test Street, London SW1A 1AA')`);
   for(let i=0;i<60&&!await client.evaluate(buttonExists('Quote delivery'));i++)await wait(25);
   await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Quote delivery').click()`);
   assert(await client.evaluate(`document.querySelector('textarea').readOnly && document.body.innerText.includes('Courier collection at the existing delivery address.') && !document.querySelector('input[value="round_trip"]')`),'Return collection uses the saved delivery address and only the approved leg');
   await client.evaluate(`window.fixtureCollection=false;window.fixtureDeliveryRequest=null;window.fixtureBadClock=true;window.showBooking('invalid-clock-quote','1 Test Street, London SW1A 1AA')`);
   for(let i=0;i<60&&!await client.evaluate(buttonExists('Quote delivery'));i++)await wait(25);
   await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Quote delivery').click()`);
   assert(await client.evaluate(`document.body.innerText.includes('Confirm the item handover times') && [...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').disabled`),'An impossible London time blocks sending and explains the issue');
   console.log('PASS independent delivery reads, elapsed Stripe payment reconciliation, and closed quote recovery at 320px and 1280px.');return;
  }
  for(const width of [320,1280]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width===320});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-delivery-panel"] button')`);attempt++)await wait(50);assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"] button').getAttribute('aria-expanded')`),'false');await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"] button').click()`);await wait(50);
   assert.equal(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-delivery-panel"] button');return button.getAttribute('aria-expanded')==='true'&&!!document.getElementById(button.getAttribute('aria-controls'))})()`),true,'The quote toggle must describe its expanded form');
   assert.match(await client.evaluate('document.body.innerText'),/Full delivery address, including postcode/);
   assert.match(await client.evaluate('document.body.innerText'),/Pricing postcode SW1A 1AA/);
   const addressState=await client.evaluate(`(() => {
    const field=document.querySelector('[data-testid="admin-delivery-panel"] textarea');
    const submit=[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat');
    const change=value=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value);
      field.dispatchEvent(new Event('input',{bubbles:true}));
    };
    window.fixtureChangeAddress=change;
    return {linkedHint:document.getElementById(field.getAttribute('aria-describedby'))?.textContent,enabled:!submit.disabled};
   })()`);
   assert.match(addressState.linkedHint,/SW1A 1AA/);
   assert(addressState.enabled);
   await client.evaluate(`window.fixtureChangeAddress('1 Test Street, SW1A 1AA or WC2N 5EJ')`);
   assert(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').disabled`));
   assert.match(await client.evaluate('document.body.innerText'),/Enter the street address and one UK postcode/);
   assert.equal(await client.evaluate('window.calls.length'),0);
   await client.evaluate(`window.fixtureChangeAddress('1 Test Street, London SW1A 1AA')`);
   assert.match(await client.evaluate('document.body.innerText'),/Added after the renter accepts the terms and pays any balance\. Member savings included\./i);
   const layout=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-delivery-panel"]'),buttons=[...panel.querySelectorAll('button')],choices=[...panel.querySelectorAll('fieldset label')];return{width:document.documentElement.scrollWidth,card:panel.getBoundingClientRect().toJSON(),buttons:buttons.map(button=>button.getBoundingClientRect().height),choices:choices.map(choice=>choice.getBoundingClientRect().height)}})()`);assert(layout.width<=width&&layout.card.right<=width&&layout.buttons.every(height=>height>=44)&&layout.choices.every(height=>height>=44),JSON.stringify(layout));
   fs.writeFileSync(`/tmp/dbc-admin-delivery-quote-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert(await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[data-testid="admin-delivery-panel"] button')].find(button=>button.textContent==='Calculate and send quote to chat');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`));
   await client.evaluate(`document.querySelector('input[value="one_way"]').click();[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);const call=await client.evaluate('window.calls[0]');assert.equal(call.ref,'rentalDelivery.createQuote');assert.equal(call.args.expectedAccountId,'account-test');assert.equal(call.args.bookingId,'booking-test');assert.equal(call.args.expectedSourceAddress,'1 Test Street, London SW1A 1AA');assert.equal(call.args.expectedBookingFingerprint.length>0,true);assert.equal(call.args.deliveryLegs,'one_way');assert.equal(call.args.deliveryAddress,'1 Test Street, London SW1A 1AA');assert.match(await client.evaluate('document.body.innerText'),/quote sent in the rental conversation: £12\.00/);
   await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"] button').click()`);await wait(50);await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);const nextCall=await client.evaluate('window.calls[1]');assert.notEqual(nextCall.args.requestId,call.args.requestId,'a new quote with the same details must not reuse a completed request ID');
   await client.evaluate(`window.failQuote=true;document.querySelector('[data-testid="admin-delivery-panel"] button').click()`);await wait(50);await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);
   assert.match(await client.evaluate('document.body.innerText'),/couldn’t confirm whether the delivery quote was sent.*check this rental and its chat before retrying.*same quote details/i,'A lost response requires reconciliation and an unchanged retry');
   await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);const retryCalls=await client.evaluate('window.calls.slice(2,4)');assert.equal(retryCalls[0].args.requestId,retryCalls[1].args.requestId,'an uncertain attempt must retain its idempotency key when retried');
  }
  for(const [status,expected] of [['paid',/already paid and active/],['checkout_open',/awaiting payment/],['creating_checkout',/payment link is being prepared/],['declined',/renter declined this delivery quote/],['expired',/delivery quote expired/],['failed',/delivery payment failed/],['unknown',/status could not be confirmed/]]){
   await client.evaluate(`window.fixtureReturnStatus=${JSON.stringify(status)};window.showBooking('booking-'+${JSON.stringify(status)},'1 Test Street, London SW1A 1AA')`);await wait(50);
   await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"] button').click()`);await wait(50);
   await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);
   const text=await client.evaluate('document.body.innerText');assert.match(text,expected);assert.doesNotMatch(text,/quote sent in the rental conversation/);
   if(status==='unknown'){
    const first=await client.evaluate('window.calls.at(-1).args.requestId');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(80);
    assert.equal(await client.evaluate('window.calls.at(-1).args.requestId'),first,'an unrecognised response must keep the retry id');
   }
  }
  await client.evaluate('window.fixtureReturnStatus=null');
  await client.evaluate(`window.fixtureQuote={_id:'quote-test',status:'checkout_open',deliveryLegs:'one_way',amountPence:1200};window.showBooking('booking-quote','1 Test Street')`);await wait(50);
  const quoteText=await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"]').innerText`);assert.match(quoteText,/Awaiting payment/);assert.match(quoteText,/Cancel delivery quote/);assert.match(quoteText,/Checks payment first.*unpaid link closes.*already-paid delivery may be recorded instead/i);
  await client.evaluate(`window.failQuote=true;[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel delivery quote').click()`);await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t confirm whether the delivery quote was cancelled.*check its latest payment and quote status before retrying/i,'A lost cancellation response is not reported as a failure or success');
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Delivery quote cancelled\. Any unpaid payment link is closed\./);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel delivery quote').click()`);await wait(50);const cancellation=await client.evaluate('window.calls.at(-1)');assert.equal(cancellation.ref,'rentalDelivery.cancelQuote');assert.equal(cancellation.args.id,'quote-test');
  assert.match(await client.evaluate('document.body.innerText'),/Delivery quote cancelled\. Any unpaid payment link is closed\./,'The cancellation result must not imply a link existed');
  await client.evaluate(`window.fixtureMissingCancellation=true;[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel delivery quote').click()`);await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t confirm whether the delivery quote was cancelled/i,'A missing receipt cannot report a successful cancellation');
  await client.evaluate(`(() => {
    const schedule=window.setTimeout;
    window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===45000?90:delay,...args);
    window.deferQuote=true;
    [...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel delivery quote').click();
  })()`);
  for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('couldn’t confirm whether the delivery quote was cancelled')`);i++)await wait(30);
  assert(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Cancel delivery quote'&&!button.disabled)`),'A stalled cancellation gives staff their control back');
  await client.evaluate(`window.finishQuote({ok:true});window.deferQuote=false;window.fixtureMissingCancellation=false`);await wait(50);
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Delivery quote cancelled\. Any unpaid payment link is closed\./,'A late receipt cannot replace the uncertain outcome');
  await client.evaluate(`window.fixtureQuote={_id:'quote-recovery',status:'checkout_open',deliveryLegs:'one_way',amountPence:1200,recoveryNeeded:true};window.showBooking('booking-recovery','1 Test Street')`);await wait(50);
  const recoveryText=await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"]').innerText`);assert.match(recoveryText,/Check and update delivery payment/);assert.match(recoveryText,/paid delivery may activate.*unpaid link may be restored or closed/);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check and update delivery payment').click()`);await wait(50);const recovery=await client.evaluate('window.calls.at(-1)');assert.equal(recovery.ref,'rentalDelivery.recoverQuotePayment');assert.equal(recovery.args.id,'quote-recovery');
  for(const [status,expected] of [['paid',/Payment confirmed\. Delivery is active/],['open',/Payment link restored/],['expired',/Unpaid link closed\. Check the account credit balance/],['failed',/Payment failed.*reserved account credit was released/],['processing',/payment status is not settled yet/],['needs_review',/payment needs review\. Check this rental and Stripe/]]){
   await client.evaluate(`window.fixtureReturnStatus=${JSON.stringify(status)};[...document.querySelectorAll('button')].find(button=>button.textContent==='Check and update delivery payment').click()`);await wait(50);
   assert.match(await client.evaluate('document.body.innerText'),expected);
  }
  await client.evaluate(`window.failQuote=true;[...document.querySelectorAll('button')].find(button=>button.textContent==='Check and update delivery payment').click()`);await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Could not confirm the delivery payment status\. Check this rental and Stripe before retrying/);
  await client.evaluate('window.fixtureReturnStatus=null');
  for(const status of ['pending','declined']){
   await client.evaluate(`window.fixtureQuote=null;window.fixtureDeliveryRequest={status:${JSON.stringify(status)}};window.showBooking('booking-request-'+${JSON.stringify(status)},'1 Test Street')`);await wait(50);
   const message=await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"]').innerText`);
   assert.match(message,status==='pending'?/Review or decline the renter’s delivery request/:/latest renter request was declined/);
   assert.doesNotMatch(message,/verification, settlement, or another change is pending/,'The specific request status should replace the generic blocked explanation');
  }
  await client.evaluate(`window.fixtureQuote=null;window.fixtureDeliveryRequest=null;window.fixtureInvoiceReviews=[{id:'receipt-1',amountPence:1200,emailStatus:'failed',canRetry:true},{id:'receipt-2',amountPence:500,emailStatus:'uncertain',canRetry:false}];window.showBooking('booking-review','1 Test Street')`);await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Email delivery needs checking before another send/);
  fs.writeFileSync('/tmp/dbc-delivery-invoice-review.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].filter(button=>button.textContent==='Retry invoice email').length`),1);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry invoice email').click()`);await wait(50);
  assert.equal((await client.evaluate('window.calls.at(-1)')).ref,'deliveryInvoice.retryReceiptEmail');
  assert.match(await client.evaluate('document.body.innerText'),/Delivery invoice email queued/);
  for (const outcome of ['unknown', 'lost']) {
   await client.evaluate(`window.fixtureInvoiceRetry=${JSON.stringify(outcome)};[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry invoice email').click()`);await wait(50);
   const text=await client.evaluate('document.body.innerText');
   assert.match(text,/couldn’t confirm the delivery invoice email was queued.*check the email record before retrying/i);
   assert.doesNotMatch(text,/Delivery invoice email queued\./i,'An unconfirmed mutation result does not report a queued email');
  }
  await client.evaluate('delete window.fixtureInvoiceRetry');
  await client.evaluate(`window.fixtureInvoiceReviews=[];window.showBooking('booking-test','1 Test Street, London SW1A 1AA');window.deferQuote=true`);await wait(50);
  await client.evaluate(`document.querySelector('[data-testid="admin-delivery-panel"] button').click()`);await wait(50);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Calculate and send quote to chat').click()`);await wait(50);
  assert.equal(await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-delivery-panel"]');return [...panel.querySelectorAll('textarea,input,button')].every(control=>control.matches(':disabled'))&&panel.querySelector('fieldset[aria-busy="true"]')!==null})()`),true,'The draft and form toggle stay locked while the quote is being sent');
  await client.evaluate(`window.showBooking('booking-next','2 Other Street, London SW1A 2AA')`);await wait(50);
  await client.evaluate(`window.finishQuote({amountPence:1200})`);await wait(50);
  const switched=await client.evaluate(`({text:document.body.innerText,buttons:[...document.querySelectorAll('button')].map(button=>({text:button.innerText,disabled:button.disabled}))})`);
  assert.doesNotMatch(switched.text,/quote sent in the rental conversation/i,'A previous rental’s result must not appear on the selected rental');
  assert(switched.buttons.some(button=>button.text==='Quote delivery'&&!button.disabled),'The new rental must not inherit the previous request’s busy state');
  console.log('PASS admin delivery panel: mobile/desktop focus, quote arguments and in-flight rental switching (synthetic fixture)');
 }finally{if(client)client.close();if(chrome.exitCode===null){const exited=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await exited}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
