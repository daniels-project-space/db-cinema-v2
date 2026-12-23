const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launchHeadlessChrome } = require('./lib/headlessChrome.cjs');
const root=path.resolve(__dirname,'..');
const helper=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',helper.slice(0,helper.indexOf('const { ConvexHttpClient'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

(async()=>{
  const bundle=await require('esbuild').build({
    stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client'; import {OrphanProposalRecovery} from './src/components/admin/OrphanProposalRecovery'; window.calls=[]; window.fixture={events:[{inboxId:'inbox-1',eventId:'verification-event-with-a-long-identifier-12345678901234567890',evidenceState:'exact',archiveId:'archive-1',bookingId:'booking-1',customerName:'Jordan Blake'},{inboxId:'inbox-2',eventId:'event-no-evidence',evidenceState:'missing'},{inboxId:'inbox-3',eventId:'event-automatic',evidenceState:'automatic'}],isDone:true,continueCursor:''};createRoot(document.getElementById('root')).render(<OrphanProposalRecovery token="admin-fixture"/>);`,resolveDir:root,loader:'tsx'},
    bundle:true,write:false,outdir:'/tmp/dbc-orphan-admin-bundle',platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'fixture-convex',setup(build){build.onResolve({filter:/^convex\/react$/},()=>({path:'react',namespace:'convex-fixture'}));build.onResolve({filter:/convex\/_generated\/api$/},()=>({path:'api',namespace:'convex-fixture'}));build.onLoad({filter:/.*/,namespace:'convex-fixture'},args=>({loader:'js',contents:args.path==='api'?'export const api={verificationRetentionReview:{orphanProposalEvents:"read",reconcileOrphanProposal:"write"}}':'export const useQuery=()=>window.fixture; export const useMutation=()=>async args=>{window.calls.push(args)};'}));}}],
  });
  const css=(await require('postcss')([require('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})).css;
  const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('content-type','text/javascript');return res.end(js);}if(req.url==='/app.css'){res.setHeader('content-type','text/css');return res.end(css);}res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;padding:12px;background:#111;font:14px Arial}main{max-width:440px;margin:auto}</style><main id="root"></main><script src="/app.js"></script>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-orphan-admin-'));
  const launch=await launchHeadlessChrome({userDataDir:profile,binary:'/opt/google/chrome/chrome'});
  let browser;
  try{
    process.env.DBC_CDP_URL=`http://127.0.0.1:${launch.port}`;browser=await connect('about:blank');await browser.cmd('Page.enable');
    for(const width of [320,390,768,1440]){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?width=${width}`});
      for(let i=0;i<100&&!await browser.evaluate('!!document.querySelector("[data-testid=orphan-proposal-recovery] summary")');i++)await wait(30);
      assert(await browser.evaluate('!!document.querySelector("[data-testid=orphan-proposal-recovery] summary")'),`recovery panel rendered at ${width}px: ${await browser.evaluate('document.body.innerText')}`);
      await browser.evaluate('document.querySelector("[data-testid=orphan-proposal-recovery] summary").click()');
      const state=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid=orphan-proposal-recovery]');return {width:document.documentElement.scrollWidth,text:card.innerText,buttons:[...card.querySelectorAll('button')].map(b=>({text:b.innerText,disabled:b.disabled,height:b.getBoundingClientRect().height})),fits:card.scrollWidth<=card.clientWidth+1}})()`);
      assert.equal(state.width,width);assert(state.fits);assert.match(state.text,/All accounts/);assert.match(state.text,/Jordan Blake · DBC-/);assert.match(state.text,/No matching evidence · history retained/);assert.match(state.text,/Automatic history check pending/);assert.equal(state.buttons.length,1);assert(state.buttons[0].disabled);assert(state.buttons[0].height>=44);
      await browser.evaluate(`(()=>{const el=document.querySelector('textarea');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(el,'Matched the exact archive session');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait(50);assert.equal(await browser.evaluate('document.querySelector("button").disabled'),false);
      await browser.evaluate('document.querySelector("button").click()');await wait(60);
      const calls=await browser.evaluate('window.calls');assert.equal(calls.length,1);assert.equal(calls[0].inboxId,'inbox-1');assert.equal(calls[0].archiveId,'archive-1');assert.equal(calls[0].reason,'Matched the exact archive session');
      assert.match(await browser.evaluate('document.querySelector("[role=status]").textContent'),/Source saved/i);
      const shot=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-orphan-admin-${width}.png`,Buffer.from(shot.data,'base64'));
    }
    console.log('PASS admin orphan recovery presentation and exact-evidence action at 320/390/768/1440.');
  }finally{browser?.close();await launch.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:150});}
})().catch(error=>{console.error(error);process.exitCode=1});
