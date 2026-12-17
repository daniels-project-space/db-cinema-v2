const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),esbuild=require('esbuild'),{spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8'),connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stockReviewSource=fs.readFileSync(path.join(__dirname,'../src/components/admin/RentalSwapStockReview.tsx'),'utf8');
assert.match(stockReviewSource,/Resend equipment update/);
assert.match(stockReviewSource,/Handover remains paused until it is confirmed/);
assert.doesNotMatch(stockReviewSource,/Retry receipt reconciliation/);
assert.match(stockReviewSource,/if \(conflicts && !conflicts\.length\) return <p role="status"/,'A resolved conflict shows only the outcome, not the paused-handover heading');
(async()=>{
 const root=path.resolve(__dirname,'..'),entry=`import React from 'react';import{createRoot}from'react-dom/client';import{RentalSwapStockReview}from'./src/components/admin/RentalSwapStockReview';createRoot(document.getElementById('root')).render(<RentalSwapStockReview token="fixture-admin" bookingId="fixture-booking"/>);`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQueries=queries=>{const args=queries.current.args;window.queryArgs=args;if(location.search.includes('read-failure')&&!args.readAttempt)return {current:Error('private stock diagnostic')};if(location.search.includes('read-stall')&&(args.readAttempt??0)<2)return {current:undefined};return {current:window.noConflicts?[]:[{id:'receipt-fixture',oldTitle:'Cinema camera',newTitle:'Full-frame lens',legacy:location.search.includes('legacy')}]}};export const useAction=()=>async args=>{window.calls.push(args);if(location.search.includes('slow-action'))return new Promise(resolve=>window.finishStockCheck=()=>{window.noConflicts=true;resolve({status:'clear'})});if(window.lostResponse)throw Error('Network error');if(window.clearConflict){window.noConflicts=!window.keepConflict;return {status:'clear'}}return {status:'review'}};export const useMutation=()=>async args=>{window.calls.push(args);return {status:'pending'}};`:`export const api={swapStockAudit:{conflicts:'conflicts',recheck:'recheck',retryLegacyDelivery:'retryLegacyDelivery'}};`}));}}]});
 const css=await require('postcss')([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}if(request.url==='/style.css'){response.setHeader('content-type','text/css');return response.end(css.css)}response.setHeader('content-type','text/html');response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#151515;color:#eee"><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>')});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stock-ui-')),chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let client;
 try{let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("section")');attempt++)await wait(100);assert.deepEqual(await client.evaluate('window.queryArgs'),{token:'fixture-admin',bookingId:'fixture-booking'});assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false);assert.equal(await client.evaluate('document.querySelector("button").getBoundingClientRect().height>=44'),true);const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-swap-stock-review-320.png',Buffer.from(screenshot.data,'base64'));await client.evaluate('document.querySelector("button").click()');await wait(100);assert.deepEqual(await client.evaluate('window.calls[0]'),{token:'fixture-admin',bookingId:'fixture-booking',id:'receipt-fixture'});assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/Check the booking and availability before handover/);
 assert.match(await client.evaluate('document.body.textContent'),/Check availability in Rental Manager and review the booking before handover/);await client.evaluate('window.lostResponse=true;document.querySelector("button").click()');await wait(100);assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/Could not confirm the stock check outcome.*Check this rental and Rental Manager before retrying/);await client.evaluate('window.lostResponse=false;window.clearConflict=true;window.keepConflict=true;document.querySelector("button").click()');await wait(100);assert.match(await client.evaluate('document.body.textContent'),/Handover paused/,'A remaining conflict keeps the handover warning');assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/Any other booking checks still apply/);
 await client.evaluate('window.keepConflict=false;document.querySelector("button").click()');await wait(100);const resolved=await client.evaluate('document.body.textContent');assert.match(resolved,/Rental Manager confirmed this equipment is clear/);assert.match(resolved,/Any other booking checks still apply/);assert.doesNotMatch(resolved,/Handover paused|Handover remains paused/,'A cleared conflict does not retain a contradictory pause warning');assert.equal(await client.evaluate('document.querySelectorAll("[role=status]").length'),1);
 await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const schedule=window.setTimeout;window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===15000?200:ms===45000?150:ms,...args);})();`});
 for(const scenario of ['read-failure','read-stall']){
   await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
   const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Retry status check')`;
   for(let i=0;i<60&&!await client.evaluate(`!!(${retry})`);i++)await wait(35);
   assert.match(await client.evaluate('document.body.textContent'),/Couldn’t load the equipment change status/);
   assert.doesNotMatch(await client.evaluate('document.body.textContent'),/private stock diagnostic/);
   await client.evaluate(`(${retry}).click()`);
   if(scenario==='read-stall'){
     assert.match(await client.evaluate('document.body.textContent'),/Checking equipment change status/);
     for(let i=0;i<60&&!await client.evaluate(`!!(${retry})`);i++)await wait(35);
     await client.evaluate(`(${retry}).click()`);
   }
   for(let i=0;i<60&&!await client.evaluate('!!document.querySelector("section")');i++)await wait(35);
   assert.match(await client.evaluate('document.body.textContent'),/Handover paused/);
   assert.equal(await client.evaluate('window.queryArgs.bookingId'),'fixture-booking');
   assert.equal(await client.evaluate('window.calls.length'),0,'A status retry never changes the receipt or provider state');
 }
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?slow-action`});
 for(let i=0;i<60&&!await client.evaluate('!!document.querySelector("section button")');i++)await wait(35);
 await client.evaluate('document.querySelector("section button").click()');
 const refresh=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Refresh stock status')`;
 for(let i=0;i<60&&!await client.evaluate(`!!(${refresh})`);i++)await wait(35);
 assert.match(await client.evaluate('document.body.textContent'),/Handover paused/);
 assert.equal(await client.evaluate('document.querySelector("section button").disabled'),true);
 await client.evaluate(`(${refresh}).click()`);
 assert.deepEqual(await client.evaluate('window.queryArgs'),{token:'fixture-admin',bookingId:'fixture-booking',readAttempt:1});
 assert.equal(await client.evaluate('window.calls.length'),1);
 await client.evaluate('window.finishStockCheck()');
 for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('equipment is clear')`);i++)await wait(35);
 assert.match(await client.evaluate('document.body.textContent'),/equipment is clear/);
 assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Handover paused/);
 console.log('PASS stock conflict UI: remaining and cleared rendered states at 320px; synthetic data only.');}finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
