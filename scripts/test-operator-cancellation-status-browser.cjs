const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'),esbuild=require('esbuild'),postcss=require('postcss');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{OperatorCancellationStatus}from'./src/components/admin/OperatorCancellationStatus';createRoot(document.getElementById('root')).render(<OperatorCancellationStatus token="owner-token" bookingId="booking-fixture"/>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
  build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQuery=()=>({id:'offer-fixture',state:location.search?'email_pending':'review',choice:'refund'});export const useMutation=ref=>async args=>{window.calls.push({ref,args});if(window.fail)throw Error('Response lost')};`:`const group=x=>new Proxy({},{get:(_,y)=>x+'.'+String(y)});export const api=new Proxy({},{get:(_,x)=>group(String(x))});`}));
 }}]});
 const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css)}res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#101113;color:white;font:14px Arial"><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>')});
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-cancel-status-')),chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let client;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);
  process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Operator cancellation settlement"]')`);attempt++)await wait(50);
  const text=await client.evaluate('document.body.innerText');assert.match(text,/possible retry of the saved Stripe refund/i);assert.match(text,/Queue refund check and retry/i);assert.equal(await client.evaluate('document.querySelector("button").disabled'),true);assert(await client.evaluate('document.documentElement.scrollWidth<=320'));
  fs.writeFileSync('/tmp/dbc-operator-cancellation-status-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await client.evaluate('document.querySelector("input[type=checkbox]").click();document.querySelector("button").click()');await wait(50);
  assert.deepEqual(await client.evaluate('window.calls[0]'),{ref:'operatorCancellationState.resumeAdmin',args:{token:'owner-token',offerId:'offer-fixture',confirmed:true,expectedChoice:'refund'}});
  await client.evaluate('window.fail=true;document.querySelector("input[type=checkbox]").click();document.querySelector("button").click()');await wait(50);
  assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/couldn’t confirm whether recovery was queued.*check the current settlement status/i);
  assert.equal(await client.evaluate('document.querySelector("input[type=checkbox]").checked'),false,'An uncertain response requires fresh review before another attempt');
  assert.equal(await client.evaluate('document.querySelector("button").disabled'),true);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?pending`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Operator cancellation settlement"]')`);attempt++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checking refund or credit email status/i,'Queued or unreconciled email is not presented as delivered');
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/email is being delivered/i);
  console.log('PASS cancellation recovery copy: explains settlement effects and requires review before retry.');
 }finally{if(client)client.close();chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve));server.close();await wait(1000);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1});
