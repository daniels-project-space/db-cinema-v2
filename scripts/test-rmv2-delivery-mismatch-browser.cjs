const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),esbuild=require('esbuild'),{spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8'),connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=path.resolve(__dirname,'..'),entry=`import React from 'react';import{createRoot}from'react-dom/client';import{RentalManagerDelivery}from'./src/components/admin/RentalManagerDelivery';const root=createRoot(document.getElementById('root'));window.renderRental=(id,token='admin-fixture')=>root.render(<RentalManagerDelivery token={token} bookingId={id}/>);window.renderRental('booking-fixture');`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/(react|server)|@cvx\/_generated\/api)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQuery=()=>window.fixtureStatus||({status:'delivered',revision:3,deliveredRevision:2,attempts:1});export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{args}])=>{window.latestReadArgs=args;return [key,window.stallStatus?undefined:useQuery()]}));export const useMutation=()=>async args=>{window.calls.push(args);if(window.delay)await new Promise((resolve,reject)=>window.rejectRetry=reject)};`:args.path==='convex/server'?'export const getFunctionName=ref=>ref;':`export const api={rmv2Delivery:{status:'status',retry:'retry'}};`}));}}]});
 const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}response.setHeader('content-type','text/html');response.end('<div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>')});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-rmv2-mismatch-')),chrome=spawn(process.env.DBC_CHROME_PATH||'/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let client;
 try{let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("button")');attempt++)await wait(100);assert.match(await client.evaluate('document.body.textContent'),/A newer rental update is not confirmed/);await client.evaluate('document.querySelector("button").click()');await wait(50);assert.deepEqual(await client.evaluate('window.calls'),[{token:'admin-fixture',bookingId:'booking-fixture',expectedRevision:3}]);console.log('PASS Rental Manager sync: older delivered revision can be safely requeued. Synthetic data only.');
 assert.equal(await client.evaluate('document.querySelector("button").textContent'),'Queue another sync');await client.evaluate(`window.delay=true;document.querySelector('button').click()`);await wait(30);assert.equal(await client.evaluate('document.querySelector("button").disabled'),true);await client.evaluate("window.rejectRetry(Error('Network error'))");await wait(30);assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/Could not confirm whether the sync was queued\. Check its status before trying again/);await client.evaluate(`document.querySelector('button').click()`);await wait(30);await client.evaluate("window.renderRental('other-booking')");await wait(30);assert.equal(await client.evaluate('document.querySelector("button").disabled'),false,'A different rental must not inherit the first rental’s pending retry');await client.evaluate("window.rejectRetry(Error('First rental sync failed'))");await wait(30);assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Could not confirm whether the sync was queued/,'A previous rental’s response must not appear on the new rental');
 await client.evaluate(`{
   const original=window.setTimeout;
   window.setTimeout=(run,delay,...args)=>original(run,delay===15000||delay===45000?100:delay,...args);
   window.calls=[];window.delay=true;window.renderRental('slow-sync');
 }`);
 const managerStatus = 'document.querySelector("[data-testid=rental-manager-sync-status]")';
 for(let attempt=0;attempt<30&&!await client.evaluate(`!!${managerStatus}?.querySelector('button')`);attempt++)await wait(30);
 await client.evaluate(`${managerStatus}.focus();${managerStatus}.querySelector('button').click()`);
 for(let attempt=0;attempt<30&&!await client.evaluate(`${managerStatus}?.innerText.includes('original sync request is still pending')`);attempt++)await wait(30);
 assert.match(await client.evaluate(`${managerStatus}.textContent`),/original sync request is still pending/);
 await client.evaluate(`${managerStatus}.querySelector('button').click()`);
 await wait(50);
 assert.deepEqual(await client.evaluate('window.calls'),[{token:'admin-fixture',bookingId:'slow-sync',expectedRevision:3}]);
 assert.deepEqual(await client.evaluate('window.latestReadArgs'),{token:'admin-fixture',bookingId:'slow-sync',readAttempt:1});
 await client.evaluate("window.rejectRetry(Error('Late network error'))");
 await wait(40);
 assert.match(await client.evaluate(`${managerStatus}.querySelector('[role=alert]').textContent`),/Could not confirm/);
 await client.evaluate(`window.calls=[];window.delay=false;window.stallStatus=true;window.renderRental('stalled-status')`);
 for(let attempt=0;attempt<30&&!await client.evaluate(`document.body.textContent.includes('Reload sync status')`);attempt++)await wait(30);
 assert.match(await client.evaluate('document.body.textContent'),/Couldn’t load the current sync status/);
 await client.evaluate(`window.stallStatus=false;document.querySelector('button').click()`);await wait(50);
 assert.match(await client.evaluate('document.body.textContent'),/A newer rental update is not confirmed/);
 assert.equal(await client.evaluate('window.calls.length'),0,'Reloading status does not queue a sync');
 await client.evaluate(`window.fixtureStatus={status:'pending',revision:4,deliveredRevision:3,attempts:0,outboundPaused:true};window.renderRental('paused-booking')`);await wait(50);assert.match(await client.evaluate('document.body.textContent'),/Sync paused.*latest update not confirmed/i);assert.doesNotMatch(await client.evaluate('document.body.textContent'),/retrying automatically/i);assert.equal(await client.evaluate('!!document.querySelector("button")'),false,'A paused sender must not offer an ineffective retry');
 await client.evaluate(`window.fixtureStatus={status:'delivered',revision:4,deliveredRevision:4,attempts:1,outboundPaused:true};window.renderRental('delivered-booking')`);await wait(50);assert.match(await client.evaluate('document.body.textContent'),/Latest rental update delivered/,'A previously confirmed current revision remains delivered when the sender is paused');
 for(const [kind,title,help] of [['website_allocation','Website allocation needs review','Check the original item allocation against Rental Manager'],['manager_claim','Rental Manager stock claim unconfirmed','Check the original Rental Manager booking']]) {
   await client.evaluate(`window.fixtureStatus={status:'attention',revision:4,deliveredRevision:2,attempts:57,overdueReview:${JSON.stringify(kind)}};window.renderRental(${JSON.stringify(kind)})`);
   for(let attempt=0;attempt<30&&!await client.evaluate(`document.querySelector('[aria-label="Paid stock reconciliation"]')?.innerText.includes(${JSON.stringify(title)})`);attempt++)await wait(30);
   const card=await client.evaluate(`document.querySelector('[aria-label="Paid stock reconciliation"]')?.innerText`);
   assert(card.includes(title));assert(card.includes(help));assert(card.includes('Scheduled return has passed'));
   assert.equal(await client.evaluate(`!!document.querySelector('button')`),false,'A parked historic exception offers read-only guidance');
 }
 for (const [status, deliveredRevision, heading] of [
   ['pending', 3, 'Return update awaiting confirmation'],
   ['attention', 3, 'Return sync needs review'],
   ['delivered', 4, 'Return update confirmed'],
 ]) {
   const state = { bookingStatus: 'returned', status, revision: 4, deliveredRevision, attempts: status === 'attention' ? 12 : 0 };
   await client.evaluate(`window.fixtureStatus=${JSON.stringify(state)};window.renderRental(${JSON.stringify(`returned-${status}`)})`);
   for (let attempt = 0; attempt < 30 && !await client.evaluate(`document.body.textContent.includes(${JSON.stringify(heading)})`); attempt++) await wait(30);
   const copy = await client.evaluate('document.body.textContent');
   assert(copy.includes(heading), `Returned booking shows ${heading}`);
   assert.doesNotMatch(copy, /before handover/i);
   if (status !== 'delivered') assert.match(copy, /check.*stock before.*another rental/i);
 }
 assert.equal(await client.evaluate('window.calls.length'), 0, 'Return sync status only reads the current outcome');
 console.log('PASS distinct stock guidance for overdue paid rentals and recorded returns.');
 }finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
