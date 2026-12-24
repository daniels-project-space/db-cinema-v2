const { launchHeadlessChrome } = require('./lib/headlessChrome.cjs');
const assert = require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), http=require('node:http'), esbuild=require('esbuild');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=path.resolve(__dirname,'..');
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{ReturnSettlementReview}from'./src/components/admin/ReturnSettlementReview';const root=createRoot(document.getElementById('root'));window.renderFixture=(stale=false)=>root.render(<ReturnSettlementReview data={{draft:false,statement:{depositRefundState:'succeeded'},financial:{depositRefund:50,holdRelease:0,damageFromHold:0,damageFromDeposit:0,lateAssessed:0,lateWaived:0},refundObservation:{cash:{state:'failed'},capturedHold:{state:'unavailable'},stale},email:{to:'fixture@example.invalid',subject:'Fixture',html:''}}} busy={false} enabled={true} onReview={()=>{window.reviewCalls++}}/>);window.reviewCalls=0;window.renderFixture();`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:'out',platform:'browser',format:'iife',jsx:'automatic',loader:{'.css':'local-css'}});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js)}if(req.url==='/bundle.css'){res.setHeader('content-type','text/css');return res.end(css)}res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-observation-ui-'));const launched=await launchHeadlessChrome({userDataDir:profile,binary:process.env.DBC_CHROME_PATH||'/opt/google/chrome/chrome'});const chrome=launched.chrome;let client;
 try{process.env.DBC_CDP_URL=`http://127.0.0.1:${launched.port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
 for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=return-current-refund-status]")');attempt++)await wait(100);
 for(const width of [320,390,1280]){
  await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await client.evaluate('window.renderFixture(false)');await wait(100);
  const result=await client.evaluate(`(()=>({body:document.body.textContent,status:document.querySelector('[data-testid=return-current-refund-status]')?.textContent,width:document.documentElement.scrollWidth,calls:window.reviewCalls}))()`);
  assert.match(result.body,/Cash refund on issued statement/);assert.doesNotMatch(result.body,/Cash refund confirmed by Stripe/);assert.match(result.status,/Failed; requires review/);assert.match(result.status,/Could not confirm; requires review/);assert(result.width<=width,`overflow at ${width}: ${result.width}`);assert.equal(result.calls,0);
  await client.evaluate('window.renderFixture(true)');await wait(100);const stale=await client.evaluate(`document.querySelector('[data-testid=return-current-refund-status]').textContent`);assert.match(stale,/rental changed during the check/);assert.doesNotMatch(stale,/Failed; requires review/);
 }
 console.log('PASS return observation browser: saved/current status, stale warning and responsive widths; synthetic data only');
 }finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
