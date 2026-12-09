const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{RentalPricePanel}from'./src/components/rentals/RentalPricePanel';const root=createRoot(document.getElementById('root'));window.mountPrice=(token='renter-token',bookingId='rental-1')=>root.render(<><button id="chat-control" onClick={()=>window.chatClicks=(window.chatClicks||0)+1}>Chat action</button><RentalPricePanel token={token} bookingId={bookingId} admin={location.search.includes("admin")}/></>);window.mountPrice();`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|@\/lib\/chatLinks)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:root,contents:args.path==='convex/react'?`import{useSyncExternalStore}from'react';export const useQuery=ref=>useSyncExternalStore(cb=>{if(ref==='rentalPriceState.preview')window.updatePreview=cb;else window.update=cb;return()=>{}},()=>{if(window.failQuery)throw Error('fixture query failure');return ref==='rentalPriceState.preview'?window.previewData:window.rows});export const usePaginatedQuery=()=>{const data=useSyncExternalStore(cb=>{window.updateHistory=cb;return()=>{}},()=>window.historyData);return {...data,loadMore:()=>{window.historyData={results:[...data.results,...window.older],status:'Exhausted'};window.updateHistory()}}};export const useAction=ref=>async args=>{window.calls.push({ref,args});if(window.failAction)throw Error('StripeError: private provider diagnostic');if(window.holdAction)return await new Promise(resolve=>{window.finishAction=resolve});return {applied:true}};export const useMutation=useAction;`:args.path==='@cvx/_generated/api'?`const group=x=>new Proxy({},{get:(_,y)=>x+'.'+String(y)});export const api=new Proxy({},{get:(_,x)=>group(String(x))});`:args.path==='@/lib/pricing'?`export const formatGbp=n=>'£'+Number(n).toFixed(2);`:`export const approvedStripeCheckoutUrl=url=>url?.startsWith('https://checkout.stripe.com/')?url:null;`}));
  }}]});
  const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css)}res.setHeader('content-type','text/html');res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#101113;color:white;font:14px Arial"><div id="root"></div><script>window.calls=[];window.allowConfirm=false;window.confirm=(message)=>{window.confirmText=message;return window.allowConfirm};window.historyData={results:[{id:'refund-1',status:'refund_review',delta:10,createdAt:1000},{id:'refund-2',status:'refund_pending',delta:20,createdAt:2000},{id:'payment-review',status:'payment_review',delta:40,createdAt:4000}],status:'CanLoadMore'};window.older=[{id:'refund-old',status:'refund_review',delta:30,createdAt:3000}];window.rows=[{id:'proposal-1',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25}]</script><script src="/bundle.js"></script>`)});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-price-panel-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let client;
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;
    for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental price"]')`);attempt++)await wait(50);
    const layout=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Rental price"]'),button=panel.querySelector('button');return{width:document.documentElement.scrollWidth,card:panel.getBoundingClientRect().toJSON(),buttonHeight:button.getBoundingClientRect().height,text:panel.innerText}})()`);
    assert(layout.width<=320&&layout.card.right<=320&&layout.buttonHeight>=44,JSON.stringify(layout));assert.match(layout.text,/£100\.00 → £125\.00/);assert.match(layout.text,/Accept & continue to payment/);assert.match(layout.text,/Accept this change and pay the difference to update your rental/);assert.match(layout.text,/Rental security terms remain unchanged/);
    await client.evaluate(`window.rows=[{id:'proposal-1',status:'awaiting_payment',currentTotal:100,newTotal:125,delta:25}];window.update()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/check your existing payment before opening checkout/i);
    assert.match(await client.evaluate('document.body.innerText'),/Check payment & continue/);
    for(const width of [320,390]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:true});
      const bounds=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Rental price"]'),button=panel.querySelector('button');return {page:document.documentElement.scrollWidth,right:panel.getBoundingClientRect().right,height:button.getBoundingClientRect().height}})()`);
      assert(bounds.page<=width&&bounds.right<=width&&bounds.height>=44,`Resume controls fit at ${width}px: ${JSON.stringify(bounds)}`);
      fs.writeFileSync(`/tmp/dbc-price-payment-check-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`window.rows=[{id:'proposal-1',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25}];window.update()`);await wait(50);
    fs.writeFileSync('/tmp/dbc-rental-price-proposal-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.holdAction=true;document.querySelector('[aria-label="Rental price"] button').click()`);await wait(50);
    await client.evaluate(`window.finishAction(null)`);await wait(50);
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/couldn’t confirm this price change.*check this conversation/i,'An unexpected response cannot silently appear successful');
    await client.evaluate(`window.holdAction=false;window.failAction=true;document.querySelector('[aria-label="Rental price"] button').click()`);await wait(50);
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/couldn’t confirm this price change.*ask the team before trying again/i,'An uncertain provider error does not suggest a fresh payment attempt');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/StripeError|private provider diagnostic/,'Provider diagnostics are not exposed to renters');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental price"] button')`);attempt++)await wait(50);
    await client.evaluate(`window.holdAction=true;const button=document.querySelector('[aria-label="Rental price"] button');button.click();button.click()`);await wait(50);assert.equal(await client.evaluate('window.calls.length'),1,'Repeated immediate clicks cannot create a second acceptance');assert.match(await client.evaluate('document.body.innerText'),/Checking payment…/);assert.deepEqual(await client.evaluate('window.calls[0]'),{ref:'rentalPricePayments.accept',args:{token:'renter-token',id:'proposal-1',expectedNewTotal:125,expectedDelta:25}});await client.evaluate(`window.finishAction({applied:true})`);await wait(50);assert.match(await client.evaluate('document.body.innerText'),/Payment confirmed and rental price updated/);
    await client.evaluate(`window.rows=[];window.update()`);await wait(50);assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental price"]')`),true,'existing notice remains visible');
    await client.evaluate(`window.rows=[{id:'old-applied',status:'applied',newTotal:125,delta:25,invoiceReview:'Fixture private invoice issue'}];window.update()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental price"]').innerText`),/Price adjustment applied · rental total at that time £125\.00/,'A historical price adjustment must not claim its snapshot is the current rental total');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /Supplementary invoice review|Fixture private invoice issue/);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental price"] button')`);attempt++)await wait(50);
    await client.evaluate(`window.holdAction=true;document.querySelector('[aria-label="Rental price"] button').click()`);await wait(50);
    await client.evaluate(`window.rows=[{id:'proposal-2',status:'awaiting_acceptance',currentTotal:120,newTotal:130,delta:10}];window.update()`);await wait(50);
    await client.evaluate(`window.finishAction({applied:true})`);await wait(50);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Payment confirmed/,'A late response for a replaced proposal cannot confirm the new price');
    await client.evaluate(`document.querySelector('[aria-label="Rental price"] button').click()`);await wait(50);
    await client.evaluate(`window.mountPrice('another-token','rental-2')`);await wait(50);
    await client.evaluate(`window.finishAction({applied:true})`);await wait(50);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Payment confirmed/,'A response for another account or rental cannot confirm this price');
    await client.evaluate(`window.rows=[{id:'refund',status:'refund_review',delta:-10,createdAt:Date.UTC(2030,0,1)},{id:'pending',status:'refund_pending',delta:-20,createdAt:Date.UTC(2030,0,1)},{id:'payment',status:'payment_review',delta:30,createdAt:Date.UTC(2030,0,1)}];window.update()`);await wait(50);
    const renterRecoveryText=await client.evaluate('document.body.innerText');
    assert.match(renterRecoveryText,/Your refund needs a team check/);
    assert.match(renterRecoveryText,/Your refund is processing.*not been confirmed/);
    assert.match(renterRecoveryText,/Your payment needs a team check/);
    assert.match(renterRecoveryText,/Refund: £10\.00/);
    assert.doesNotMatch(renterRecoveryText,/Refund: -£/,'A price reduction is presented as the positive amount being refunded');
    assert.match(renterRecoveryText,/Extra payment: £30\.00/);
    assert.doesNotMatch(renterRecoveryText,/check Stripe|check the original payment/i,'Renters must not be asked to perform an admin-only recovery');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental price"] button').length`),0,'Recovery controls remain admin-only');
    await client.evaluate(`window.rows=[{id:'old-refund',status:'refund_review',delta:10,createdAt:Date.UTC(2030,0,1)},{id:'active-proposal',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25}];window.update()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Your refund needs a team check/,'An older unresolved refund remains visible');
    assert.match(await client.evaluate('document.body.innerText'),/Accept & continue to payment/,'An older recovery must not hide the current payment proposal');
    assert(await client.evaluate('document.documentElement.scrollWidth<=320'),'The combined recovery and payment controls fit mobile');
    fs.writeFileSync('/tmp/dbc-rental-price-combined-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Accept & continue to payment').click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls.at(-1).args.id'),'active-proposal','The payment action targets the current proposal, not the older refund');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?admin`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelectorAll('[aria-label="Rental price"] button').length>=3`);attempt++)await wait(50);
    await client.evaluate(`window.historyData={...window.historyData,results:window.historyData.results.map(row=>row.status.startsWith('refund')?{...row,delta:-row.delta}:row)};window.updateHistory()`);await wait(50);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Check or retry refund')).length`),2,'Every visible recovery gets its own control');
    const recoveryNames=await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Check or retry refund')).map(button=>button.getAttribute('aria-label'))`);
    assert.match(recoveryNames[0],/£10\.00.*Price change 1 of 3/,'The accessible action identifies the amount and its position');
    assert.match(recoveryNames[1],/£20\.00.*Price change 2 of 3/,'Repeated refund buttons are distinguishable to assistive technology');
    assert.match(await client.evaluate('document.body.innerText'),/Refund processing · Stripe has not confirmed completion/);
    assert.match(await client.evaluate('document.body.innerText'),/Refund: £10\.00/);
    assert.match(await client.evaluate('document.body.innerText'),/Extra payment: £40\.00/);
    assert.match(await client.evaluate('document.body.innerText'),/Date unavailable/,'Invalid epoch fixture timestamps are not shown as 1970 dates');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/01\/01\/1970|Invalid Date/);
    await client.evaluate(`window.historyData={...window.historyData,results:window.historyData.results.map((row,index)=>index===0?{...row,createdAt:Date.UTC(2030,0,1,12)}:row)};window.updateHistory()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/01\/01\/2030/,'A valid recorded date remains visible');
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Check or retry refund')).click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls.length'),0,'Cancelling the confirmation never calls the provider action');
    assert.match(await client.evaluate('window.confirmText'),/may retry the original refund in Stripe/i);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Check payment and possible refund')).click()`);await wait(50);
    assert.match(await client.evaluate('window.confirmText'),/may recover a payment link.*apply an existing payment.*refund/i);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Load older')).click()`);await wait(50);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Check or retry refund')).length`),3,'Loading older changes exposes another recovery');
    await client.evaluate(`window.allowConfirm=true`);await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Check or retry refund'))[2].click()`);await wait(50);
    assert.deepEqual(await client.evaluate('window.calls[0]'),{ref:'rentalPricePayments.resumeReview',args:{token:'renter-token',id:'refund-old',confirmed:true}});
    assert.match(await client.evaluate('document.body.innerText'),/refund completion is not guaranteed/i,'A check does not claim that funds were returned');
    assert(await client.evaluate('document.documentElement.scrollWidth<=320'),'Recovery controls fit mobile width');
    fs.writeFileSync('/tmp/dbc-rental-price-recoveries-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.calls=[];window.historyData={results:[
      {id:'invoice-review',status:'applied',delta:25,newTotal:125,createdAt:Date.UTC(2030,0,1),invoiceReview:'Original invoice evidence unavailable'},
      {id:'past-with-invoice',status:'applied',delta:15,newTotal:100,createdAt:Date.UTC(2029,11,15)}
    ],status:'Exhausted'};window.updateHistory()`);await wait(50);
    const collapsedReview = await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent.includes('Supplementary invoice review'))?.textContent`);
    assert.match(collapsedReview ?? '', /Supplementary invoice review\s+1/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'), /Original invoice evidence unavailable/);
    await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent.includes('Supplementary invoice review')).click()`);
    assert.match(await client.evaluate('document.body.innerText'), /£25\.00 · 01\/01\/2030\s+Original invoice evidence unavailable/);
    assert.equal(await client.evaluate('window.calls.length'), 0, 'Reading the invoice issue does not retry payment or change the booking');
    assert(await client.evaluate('document.documentElement.scrollWidth<=320'), 'Invoice review fits a narrow control rail');
    fs.writeFileSync('/tmp/dbc-rental-price-invoice-review-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.calls=[];window.historyData={results:[],status:'Exhausted'};window.previewData={current:100,newTotal:125,delta:25,direction:'increase',snapshot:'price-snapshot'};window.updateHistory();window.update()`);await wait(50);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="New rental total"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'125');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review price change').click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls.length'),0,'Reviewing a price must not send a proposal');
    assert.match(await client.evaluate('document.body.innerText'),/renter must accept and pay the difference/i);
    await client.evaluate(`window.previewData={current:110,newTotal:125,delta:15,direction:'increase',snapshot:'new-price-snapshot'};window.updatePreview()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/rental price changed or is being refreshed/i,'A changed quote requires a fresh review');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Send price proposal to renter')`),false,'A stale quote cannot be submitted');
    assert.equal(await client.evaluate('window.calls.length'),0,'Refreshing a price does not send a proposal');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review price change').click()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/£110\.00 → £125\.00/,'The new review shows the current amount');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Send price proposal to renter').click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls[0].ref'),'rentalPriceState.propose','The clearly labelled action sends a proposal, not a charge');
    assert.equal(await client.evaluate('window.calls[0].args.expectedSnapshot'),'new-price-snapshot','The action uses the reviewed current snapshot');
    await client.evaluate(`window.calls=[];window.previewData={current:100,newTotal:80,delta:-20,direction:'decrease',snapshot:'price-snapshot'};window.update()`);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="New rental total"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'80');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review price change').click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls.length'),0,'Reviewing a decrease does not submit a refund');
    assert.match(await client.evaluate('document.body.innerText'),/refund to the original payment method/i);
    assert.match(await client.evaluate('document.body.innerText'),/Rental security terms remain unchanged/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Deposit is unchanged/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Submit refund to Stripe').click()`);await wait(50);
    assert.equal(await client.evaluate('window.calls[0].ref'),'rentalPricePayments.decrease','The clearly labelled action submits a refund');
    await client.evaluate(`window.historyData={results:[{id:'proposal-admin',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Waiting for the renter to accept the price change and pay/);
    await client.evaluate(`window.historyData={results:[{id:'proposal-admin',status:'awaiting_payment',currentTotal:100,newTotal:125,delta:25}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Renter accepted the price change · waiting for payment/);
    await client.evaluate(`window.historyData={results:[{id:'old-refund',status:'refund_review',delta:10,createdAt:Date.UTC(2030,0,1)},{id:'active-proposal',status:'awaiting_payment',currentTotal:100,newTotal:125,delta:25}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Refund needs review/);
    assert.match(await client.evaluate('document.body.innerText'),/Cancel price proposal/,'The team can manage an active proposal even with an older refund to review');
    await client.evaluate(`window.historyData={results:[{id:'proposal-admin',status:'awaiting_payment',currentTotal:100,newTotal:125,delta:25}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    for (const [result, expected] of [
      [{withdrawn:true}, /Unpaid price proposal cancelled.*rental price is unchanged/i],
      [{paid:true,closed:false}, /Payment was already completed and the rental price was updated/i],
      [{paid:true,closed:true}, /refund is being checked.*confirm its status/i],
      [{}, /outcome could not be confirmed.*check this proposal/i],
    ]) {
      await client.evaluate(`window.calls=[];window.holdAction=true;[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel price proposal').click()`);await wait(50);
      assert.equal(await client.evaluate('window.calls[0].ref'),'rentalPricePayments.withdraw','The cancel button checks the original proposal');
      await client.evaluate(`window.finishAction(${JSON.stringify(result)})`);await wait(50);
      assert.match(await client.evaluate('document.body.innerText'),expected,'The outcome must distinguish closing an unpaid proposal from an already completed payment');
    }
    await client.evaluate(`window.calls=[];window.holdAction=true;[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel price proposal').click()`);await wait(50);
    await client.evaluate(`window.historyData={results:[{id:'new-proposal',status:'awaiting_payment',currentTotal:125,newTotal:135,delta:10}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    await client.evaluate(`window.finishAction({withdrawn:true})`);await wait(50);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Unpaid price proposal cancelled/,'A late result must not describe a replacement proposal');
    await client.evaluate(`window.calls=[{ref:'prior'}];window.holdAction=false;window.historyData={results:[{id:'proposal-admin',status:'awaiting_payment',currentTotal:100,newTotal:125,delta:25}],status:'Exhausted'};window.updateHistory()`);await wait(50);
    await client.evaluate(`window.failQuery=true;window.update()`);await wait(100);
    assert.match(await client.evaluate('document.body.innerText'),/Rental price controls couldn’t load\. Your chat is still available/,'A query error stays inside the price panel');
    await client.evaluate(`document.querySelector('#chat-control').click()`);
    assert.equal(await client.evaluate('window.chatClicks'),1,'A sibling chat control still works while price controls fail');
    assert(await client.evaluate(`document.documentElement.scrollWidth<=320`),'The retry control fits a narrow mobile screen');
    fs.writeFileSync('/tmp/dbc-rental-price-error-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate('window.calls.length'),1,'A query failure and recovery do not perform another payment action');
    await client.evaluate(`window.failQuery=false;[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry price controls').click()`);await wait(100);
    assert.match(await client.evaluate('document.body.innerText'),/Renter accepted the price change · waiting for payment/,'Retry restores the original rental state');
    console.log('PASS price proposal actual component: mobile geometry, clear payment actions and acceptance arguments (synthetic data)');
  }finally{if(client)client.close();chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve));server.close();await wait(1000);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})().catch(error=>{console.error(error);process.exitCode=1});
