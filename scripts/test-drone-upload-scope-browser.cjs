const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {DroneLicenceUpload} from './src/components/rentals/DroneLicence';const root=createRoot(document.getElementById('root'));window.renderUpload=(bookingId,token,checkoutSessionId)=>root.render(<DroneLicenceUpload bookingId={bookingId} token={token} checkoutSessionId={checkoutSessionId} status="missing"/>);window.renderUpload('booking-one','token-one','session-one');`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NEXT_PUBLIC_CONVEX_URL':'"https://fixture.convex.cloud"'},plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:'export const api={};export const useMutation=()=>()=>{};export const useQuery=()=>null;'}));}}]});
  const server = http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text);}response.setHeader('content-type','text/html');response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.requests=[];window.fetch=(url,options)=>{window.requests.push({url,authorization:options.headers.Authorization,session:options.headers["X-Checkout-Session"]});return new Promise(resolve=>window.resolveUpload=resolve)}</script><script src="/bundle.js"></script>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-drone-scope-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let client;
  try {
    let port;for(let attempt=0;attempt<100&&!port;attempt++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});await wait(300);
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File(['synthetic'],'licence.png',{type:'image/png'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);await wait(80);
    assert.equal(await client.evaluate('document.querySelector("input").disabled'),true,'The first upload is pending');
    assert.deepEqual(await client.evaluate('window.requests[0]'),{url:'https://fixture.convex.site/renter-drone-document?bookingId=booking-one',authorization:'Bearer token-one',session:'session-one'});
    await client.evaluate(`window.renderUpload('booking-two','token-two','session-two')`);await wait(80);
    assert.equal(await client.evaluate('document.querySelector("input").disabled'),false,'A different rental must not inherit the first upload state');
    await client.evaluate(`window.resolveUpload({ok:false,text:async()=> 'Old rental upload failed'})`);await wait(80);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Old rental upload failed/,'An old failure cannot appear on the new rental');
    console.log('PASS drone licence upload scopes in-flight state to the selected synthetic rental.');
  } finally {if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done;}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1});
