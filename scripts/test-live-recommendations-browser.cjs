/** Native browser; actual React consumers and registered query with controlled
 * local transport/records. Never changes production or staging inventory. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),os=require('node:os');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(root+'/scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
module.exports=async function(){
 const esbuild=require('esbuild'),entry=root+'/scripts/fixtures/live-recommendations.tsx',dir=fs.mkdtempSync(os.tmpdir()+'/dbc-live-react-');
 const provider=`import React from 'react';import {useFixtureQuery,useFixtureQueries,useFixtureCart,useFixtureAction,useFixtureConvex} from ${JSON.stringify(entry)};export const useQuery=useFixtureQuery,useQueries=useFixtureQueries,useCart=useFixtureCart,useAction=useFixtureAction,useConvex=useFixtureConvex;export const useMutation=()=>async()=>null;export const usePaginatedQuery=()=>({results:[],status:"Exhausted",loadMore(){},isLoading:false});export const useAccount=()=>({me:null,token:null});export const useGafferSession=()=>({state:'idle',speaking:false,secs:0,dockOpen:false,setDockOpen:()=>{}});export const useRouter=()=>({push:()=>{}}),usePathname=()=>'/';export function GafferCall(){return null}export function SiteHeader(){return null}export function GearLoopBanner(){return null}export function SmartImage({src,alt,className='',fit='contain'}){return React.createElement('div',{className,style:{position:'relative',overflow:'hidden'}},React.createElement('img',{src,alt,style:{objectFit:fit,position:'absolute',inset:0,width:'100%',height:'100%'}}))};export default function Link({href,children,...props}){return React.createElement('a',{href,...props},children)}`;
 const mockAPI=`const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs,internal=refs;`;
 await esbuild.build({entryPoints:[entry],outfile:dir+'/fixture.js',bundle:true,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},logLevel:'silent',plugins:[{name:'controlled-transport',setup(build){
  build.onResolve({filter:/(_generated\/server|_generated\/api|convex\/react|next\/navigation|next\/link|components\/(cart\/CartProvider|account\/AccountProvider|gaffer\/GafferSession|GafferCall|SiteHeader|GearLoopBanner|SmartImage))$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.endsWith('_generated/api')?mockAPI:args.path.endsWith('_generated/server')?'export const query=x=>x,mutation=x=>x,internalQuery=x=>x,internalMutation=x=>x,action=x=>x,internalAction=x=>x;':provider,loader:'tsx',resolveDir:root}));
 }}]});
 const postcss=require('postcss'),css=await postcss([require('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(root+'/src/app/globals.css','utf8'),{from:root+'/src/app/globals.css'}).then(result=>result.css);
 const server=http.createServer((req,res)=>{
  if(req.url==='/fixture.js'){res.setHeader('Content-Type','application/javascript');return res.end(fs.readFileSync(dir+'/fixture.js'));}
  if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');return res.end(`${css}\n:root{--font-inter:Inter,sans-serif;--font-grotesk:"Space Grotesk",sans-serif}`);}
  if(req.url==='/site-fonts.css'){res.setHeader('Content-Type','text/css');return res.end(fs.readFileSync(root+'/src/app/fonts.css'));}
  if(/^\/fonts\/[\w.-]+\.woff2$/.test(req.url)){res.setHeader('Content-Type','font/woff2');return res.end(fs.readFileSync(path.join(root,'public',req.url)));}
  if(req.url==='/images/home/maintained-cinema-gear-20261028.webp'){res.setHeader('Content-Type','image/webp');return res.end(fs.readFileSync(root+'/public/images/home/maintained-cinema-gear-20261028.webp'));}
  res.setHeader('Content-Type','text/html');
  res.end('<!doctype html><html><head><title>DB Cinema rental recommendations</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/site-fonts.css"><link rel="stylesheet" href="/fixture.css"></head><body class="font-sans antialiased bg-charcoal-950 text-white/90"><main id="root"></main><script src="/fixture.js"></script></body></html>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let c;const errors=[],wait=ms=>new Promise(r=>setTimeout(r,ms));
 try{
  c=await connect('about:blank');await c.cmd('Page.enable');await c.cmd('Runtime.enable');await c.cmd('Page.bringToFront');c.on(m=>{if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')errors.push(m.params.args.map(a=>a.description||a.value).join(' '));});
  await c.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await c.cmd('Page.navigate',{url:origin});
  async function until(expr,label){for(let i=0;i<150;i++){if(await c.evaluate(expr))return;await wait(100);}throw Error(label+': '+await c.evaluate('JSON.stringify({body:document.body?.innerText?.slice(-1500),fixtureError:window.fixture?.error,fixtureReady:!!window.fixture})')+' ERRORS '+JSON.stringify(errors));}
  const has=text=>`document.body?.innerText?.includes(${JSON.stringify(text)})??false`;
  async function click(expr){await until(`!!(${expr})`,'Button exists');await c.evaluate(`(${expr}).scrollIntoView({block:'center',behavior:'instant'});(${expr}).click()`);await wait(30);}
  const exact=text=>`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
  const card=text=>`[...document.querySelectorAll('section button')].find(b=>b.textContent.includes(${JSON.stringify(text)}))`;
  await until(has('Canon EF 50mm prime'),'Native EF lens recommendation');assert(!await c.evaluate(has('Sony FE 90mm')));
  if(process.env.DBC_ASSEMBLY_EDIT_BRIEF_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly');window.assemblyRequests=[];const original=window.fetch;window.fetch=async(url,options)=>{if(String(url)!=='/api/assemble')return original(url,options);window.assemblyRequests.push(JSON.parse(options.body));const response=await original(url,options);if(window.assemblyRequests.length!==2)return response;const plan=await response.json();plan.stages=plan.stages.filter(stage=>stage.key!=='light');return new Response(JSON.stringify(plan),{status:200})};`);
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
   await until(`!!(${card('Blackmagic Pocket 6K')})`,'The initial assembly appears');await click(card('Blackmagic Pocket 6K'));await click(exact('Next'));await click(exact('Next'));await click(card('Nanlite key light'));
   assert(await c.evaluate(`!document.querySelector('p > div')`),'Formatted stage notes must not nest a block inside a paragraph');
   const add=exact('Add 2 to basket'),edit=exact('Edit brief');
   await until(`!!(${add})&&!(${add}).disabled&&!!(${edit})`,'A selected kit can be edited');
   await c.evaluate(`fixture.pauseCartAdd();(${add}).click();(${edit}).click()`);
   await until('fixture.cartAddPaused()','The basket update is in flight');
   assert(await c.evaluate(`!!(${edit})&&(${edit}).disabled`),'Editing stays fenced even when clicked in the same event turn as an add');
   await c.evaluate('fixture.resumeCartAdd()');await until(`fixture.getBasket().length===2`,'The original add completes');
   await until(`!!(${edit})&&!(${edit}).disabled`,'Editing resumes after the basket update');await c.evaluate('fixture.clearBasket()');
   await click(edit);await until(`document.activeElement===(${exact('Interview')})`,'Focus returns to the brief');await click(exact('Interview'));await click(exact('Small crew'));await click(exact('22'));await click(exact('23'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Audio'));await click(exact('Build my kit'));
   await until(`window.assemblyRequests.length===2&&!!(${card('Blackmagic Pocket 6K')})`,'The edited brief is rebuilt');
   const request=await c.evaluate('window.assemblyRequests[1]');assert.equal(request.start.slice(-2),'22');assert.equal(request.end.slice(-2),'23');assert(request.categories.includes('Audio'));
   await until(`!!(${add})&&(${add}).disabled`,'A retained item from a removed category blocks the rebuilt kit');
   await c.evaluate(`fixture.patch('ef-body',{marketingOnly:true})`);await until(`!!(${add})&&(${add}).disabled`,'A retained item that is no longer rentable blocks the kit');
   for(let i=0;i<8;i++){if(await c.evaluate(`!!(${exact('Review kit')})`)){await click(exact('Review kit'));break;}await click(exact('Next'));}
   await until(has('No longer available to rent.'),'The retained item explains why it cannot be added');
   assert(await c.evaluate(has('Not requested in your updated categories.')),'A removed category explains its retained item');
   await click(`document.querySelector('button[aria-label^="Remove Nanlite key light"]')`);
   assert.equal(await c.evaluate('fixture.getBasket().length'),0,'An invalid retained selection never enters the basket');
   await c.evaluate(`fixture.patch('ef-body',{marketingOnly:false})`);
   const addOne=exact('Add 1 to basket');await until(`!!(${addOne})&&!(${addOne}).disabled`,'The corrected kit can be added');await click(addOne);
   await until('fixture.getBasket().length===1','The corrected kit reaches the basket');
   const [line]=await c.evaluate('fixture.getBasket()');assert.equal(line.start.slice(-2),'22');assert.equal(line.end.slice(-2),'23');
   await c.evaluate('fixture.clearBasket()');await click(`document.querySelector('button[aria-label^="Remove Blackmagic Pocket 6K"]')`);
   await until(has('Nothing selected yet'),'Removing the camera keeps the review open when the gear steps change');
   assert(await c.evaluate('document.documentElement.scrollWidth<=innerWidth'),'The edit flow fits the phone viewport');
   console.log('PASS edited brief preserves and rechecks gear and fences in-flight basket updates.');return;
  }
  if(process.env.DBC_GAFFER_CARD_BASKET_RACE_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.setMode('chat')`);
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Chat with Gaffer'))`);
   await until(`!!document.querySelector('[aria-label="Message Gaffer"]')`,'The widget is ready to receive a renter message');
   await c.evaluate(`document.querySelector('[aria-label="Message Gaffer"]').focus()`);
   await c.cmd('Input.insertText',{text:'Recommend a kit'});
   await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   const lightAdd = `document.querySelector('a[href="/gear/key-light"]')?.closest('[data-testid="gaffer-recommendation-card"]')?.querySelector('[data-testid="gaffer-recommendation-primary-action"]')`;
   await until(`!!(${lightAdd})&&! (${lightAdd}).disabled`,'The live Gaffer choice has an add action');
   await c.evaluate('fixture.pauseCartAdd()');
   await click(lightAdd);
   await until('fixture.cartAddPaused()','The basket update is queued');
   await c.evaluate(`fixture.basket('e-body')`);
   await until(`!!document.querySelector('a[href="/gear/e-prime"]')`,'The chat has refreshed for the new camera and basket');
   await c.evaluate('fixture.resumeCartAdd()');
   await until(has('Your basket changed. Review the refreshed gear'),'The stale action reports that the basket changed');
   assert.equal(await c.evaluate(`fixture.getBasket().some(item=>item.listingId==='key-light')`),false);
   await click(lightAdd);
   await until(`fixture.getBasket().some(item=>item.listingId==='key-light')`,'An explicit click on the rechecked card adds the correct item');
   assert.equal(await c.evaluate('fixture.counts.model'),1,'No additional model run is needed');
   console.log('PASS Gaffer waits for a new click when the basket changes during a queued recommendation.');
   return;
  }
  if(process.env.DBC_ASSEMBLY_BUILD_TIMEOUT_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly')`);
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);
   await c.evaluate(`(() => {
     const timer=window.setTimeout,fetchKit=window.fetch;
     window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?230:ms,...args);
     window.kitAttempts=[];
     window.fetch=(url,options)=>{
       if(url!=='/api/assemble')return fetchKit(url,options);
       window.kitAttempts.push(options);
       if(window.kitAttempts.length===1)return Promise.resolve({ok:true,json:()=>new Promise(resolve=>{window.finishOldKit=resolve})});
       return fetchKit(url,options);
     };
     (${exact('Build my kit')}).click();(${exact('Build my kit')})?.click();
   })()`);
   await until(has('The kit preview timed out'),'A stalled response body is recoverable');
   assert(await c.evaluate(`window.kitAttempts.length===1&&window.kitAttempts[0].signal.aborted`));
   await click(exact('Build my kit'));
   await until(`!!(${card('Blackmagic Pocket 6K')})`,'Retry returns a stock-backed list');
   assert(await c.evaluate(`window.kitAttempts[0].body===window.kitAttempts[1].body`),'The renter retains the complete brief');
   await c.evaluate(`window.finishOldKit({reply:'Superseded preview',stages:[],compatibilityKits:[]})`);
   await wait(100);
   assert.equal(await c.evaluate(has('Superseded preview')),false);
   assert(await c.evaluate('document.documentElement.scrollWidth<=innerWidth'));
   console.log('PASS kit builder times out while keeping the same brief and ignores a late preview.');
   return;
  }
  if(process.env.DBC_ASSEMBLY_BASKET_TIMEOUT_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly')`);
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
   await click(card('Blackmagic Pocket 6K'));
   const add=exact('Add 1 to basket');
   await until(`!!(${add})&&! (${add}).disabled`,'The selected kit is ready');
   await c.evaluate(`(() => {const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?230:ms,...args);fixture.pauseCartAdd();(${add}).click();})()`);
   await until('fixture.cartAddPaused()','The original update is queued');
   await until(`!!(${exact('Checking basket…')})&&(${exact('Checking basket…')}).disabled`,'A pending basket update stays fenced');
   await c.evaluate('fixture.resumeCartAdd()');
   await until(has('Couldn’t confirm the update'),'An undispatched timed-out update stops safely');
   assert.equal(await c.evaluate('fixture.getBasket().length'),0);
   await until(`!!(${add})&&! (${add}).disabled`,'Fresh click may update the basket');
   await c.evaluate('fixture.pauseKitReceipt()');
   await click(add);
   await until(`fixture.cartAddPaused()&&fixture.getBasket().some(item=>item.listingId==='ef-body')`,'The fresh update adds the selected kit before its receipt');
   await until(`!!(${exact('Checking basket…')})&&(${exact('Checking basket…')}).disabled`,'An applied update stays fenced while its receipt is pending');
   await c.evaluate('fixture.resumeCartAdd()');
   await until(`!(${exact('Checking basket…')})&&!document.querySelector('[role="alert"]')`,'The late success leaves the kit in the basket');
   assert.equal(await c.evaluate('fixture.getBasket().length'),1);
   console.log('PASS kit builder basket timeout blocks a delayed add and permits a fresh confirmed click.');
   return;
  }
  if(process.env.DBC_ASSEMBLY_STOCK_RETRY_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly')`);
   await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
   await until(`!!(${card('Blackmagic Pocket 6K')})`,'The builder offers a stock-backed camera');
   await click(card('Blackmagic Pocket 6K'));
   const add = exact('Add 1 to basket');
   await until(`!!(${add})&&! (${add}).disabled`,'The selected kit is ready');
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await c.evaluate('fixture.setRecommendationFailure(true)');
   await until(`!!(${exact('Retry availability')})`,'A failed stock lookup shows a retry');
   assert(await c.evaluate(`(${card('Blackmagic Pocket 6K')})?.disabled&&(${add})?.disabled`),'The preserved card and basket action stay disabled while stock is unconfirmed');
   assert.equal(await c.evaluate('fixture.getBasket().length'),0);
   await c.evaluate(`(${exact('Retry availability')}).scrollIntoView({block:'center',behavior:'instant'})`);
   assert.equal(await c.evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'Stock recovery fits the phone viewport');
   fs.writeFileSync('/tmp/dbc-assembly-stock-retry-390.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   await c.evaluate(`fixture.setRecommendationFailure(false);(${exact('Retry availability')}).click()`);
   await until(`!!(${add})&&! (${add}).disabled`,'Recovered stock restores the same selected kit');
   await click(add);
   await until(`fixture.getBasket().some(item=>item.listingId==='ef-body')`,'The selected camera reaches the basket after stock recovers');
   assert.equal(await c.evaluate('fixture.counts.model'),1,'Retry does not rerun the model');
   console.log('PASS kit builder stock recovery preserves the selection and waits for current stock.');
   return;
  }
  if(process.env.DBC_ASSEMBLY_BATTERY_COPY_ONLY==='1'){
   await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly-battery-copy')`);await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
   await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
   await until(`!!(${card('Sony FX3 body with NP-FZ100 battery')})`,'The synthetic camera bundle with a documented battery appears');
   await click(card('Sony FX3 body with NP-FZ100 battery'));await click(exact('Next'));
   const copy=await c.evaluate('document.body.innerText');
   assert(copy.includes('This kit already includes a battery. Add another only if you need a spare.'),`Included gear is described without an inaccurate booking claim: ${copy.slice(-1000)}`);
   assert(!copy.includes('the set’s unit is already booked'),'A basket selection is never described as inventory already booked');
   for(const [width,height] of [[390,844],[1440,1000]]){
    await c.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width===390});await wait(150);
    const proof=await c.evaluate(`(()=>{const note=[...document.querySelectorAll('p')].find(p=>p.textContent.includes('This kit already includes a battery.'));const rect=note?.getBoundingClientRect();return{scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth,note:rect?{left:rect.left,right:rect.right,width:rect.width}:null,text:note?.innerText}})()`);
    assert(proof.scrollWidth<=width&&proof.note&&proof.note.left>=0&&proof.note.right<=width,`Included-item copy stays within the ${width}px viewport: ${JSON.stringify(proof)}`);
    fs.writeFileSync(`/tmp/dbc-assembly-included-battery-${width}.png`,Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   }
   console.log('PASS included-battery copy and layout at 390/1440px');return;
  }
  if(process.env.DBC_RECOMMENDATIONS_ONLY==='1'){
   await until(has('Nanlite key light'),'Related lighting item');
   await click(card('Nanlite key light'));
   await until(`!!(${exact('Add 1 to kit')})`,'Explicit add-to-basket action appears after selection');
   assert.equal(await c.evaluate('fixture.getBasket().length'),2,'Selecting a suggestion alone does not mutate the basket');
   await click(`document.querySelector('[data-testid="recommendation-day-plus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total!==undefined`,'Server quote appears for the longer stay');
   const expected=await c.evaluate('fixture.expected("key-light",3)');
   const quoted=await c.evaluate(`(()=>{const node=document.querySelector('[data-testid="recommendation-duration-quote"]');return {total:Number(node.dataset.total),saving:Number(node.dataset.saving),text:node.innerText,days:document.querySelector('[data-testid="recommendation-rental-days"]').innerText}})()`);
   assert.equal(quoted.total,expected.total,'Displayed selected-item total matches the shared authoritative rental-pricing ladder');
   assert.equal(quoted.saving,expected.saved,'Long-stay incentive matches the official quote savings');
   assert(quoted.text.includes('Save'),'The incentive is clearly shown beside the live total');
   await click(`document.querySelector('[data-testid="recommendation-day-minus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-rental-days"]')?.innerText==='2 days'`,'The add-on can be shortened to the source rental period');
   assert(await c.evaluate(`!document.querySelector('[data-testid="recommendation-day-minus"]').disabled`),'The renter can shorten an independently priced add-on below the source rental duration');
   await click(`document.querySelector('[data-testid="recommendation-day-minus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-rental-days"]')?.innerText==='1 day'`,'The one-day add-on can fit a single day of the shoot');
   await until(`Number(document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total)===fixture.expected('key-light',1).total`,'The server quotes the one-day price');
   await click(`document.querySelector('[data-testid="recommendation-day-plus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-rental-days"]')?.innerText==='2 days'`,'The stepper returns to the source rental period');
   await click(`document.querySelector('[data-testid="recommendation-day-plus"]')`);
   await until(`Number(document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total)===fixture.expected('key-light',3).total`,'The exact three-day upsell quote returns');
   await c.evaluate('fixture.setExtensionUnavailable(true)');
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.innerText.includes('not available')`,'A longer-date stock conflict blocks the offer');
   assert.equal(await c.evaluate(`!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add 1 to kit'&&!b.disabled)`),false,'Unavailable date extension cannot be added');
   assert.equal(await c.evaluate('fixture.getBasket().length'),2,'A failed extension preview leaves the basket unchanged');
   await c.evaluate('fixture.setExtensionUnavailable(false)');
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total!==undefined`,'The live quote returns after stock is restored');
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await wait(100);
   const mobileLayout=await c.evaluate(`(()=>{const panel=document.querySelector('[data-testid="recommendation-duration-quote"]')?.closest('section'),rect=panel?.getBoundingClientRect();return {scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth,panel:rect?{left:rect.left,right:rect.right,width:rect.width}:null,controls:[...document.querySelectorAll('[data-testid^="recommendation-day-"]')].map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,visible:r.width>0}})}})()`);
   assert(mobileLayout.scrollWidth<=mobileLayout.viewport,`Related-item layout has no horizontal overflow on mobile: ${JSON.stringify(mobileLayout)}`);
   assert(mobileLayout.panel&&mobileLayout.panel.left>=0&&mobileLayout.panel.right<=390,`Multi-day quote stays within the mobile viewport: ${JSON.stringify(mobileLayout)}`);
   assert(mobileLayout.controls.length===2&&mobileLayout.controls.every(control=>control.visible&&control.left>=0&&control.right<=390),`Both day controls fit on mobile: ${JSON.stringify(mobileLayout)}`);
   fs.writeFileSync('/tmp/dbc-recommendations-duration-mobile.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
   fs.writeFileSync('/tmp/dbc-recommendations-duration.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   await c.evaluate('fixture.corruptNextQuote()');
   await click(exact('Add 1 to kit'));
   await until(`document.querySelector('[role="alert"]')?.innerText.includes('quote changed')`,'A quote with mismatched line identity is rejected');
   assert.equal(await c.evaluate(`fixture.getBasket().some(item=>item.listingId==='key-light')`),false,'A mismatched price is never assigned to the selected listing');
   await c.evaluate('fixture.changeStockDuringNextQuote()');
   await click(exact('Add 1 to kit'));
   await until(`document.querySelector('[role="alert"]')?.innerText.includes('not available')`,'Stock changing during the final quote is checked again before insertion');
   assert.equal(await c.evaluate('fixture.getBasket().length'),2,'A stock change during pricing leaves every selected line out of the basket');
   await c.evaluate('fixture.setExtensionUnavailable(false)');
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total!==undefined`,'A fresh quote is available after stock recovers');
   await c.evaluate('fixture.disableListingDuringNextQuote()');
   await click(exact('Add 1 to kit'));
   await until(`document.querySelector('[role="alert"]')?.innerText.includes('not available')`,'A listing withdrawn during pricing is checked again before insertion');
   assert.equal(await c.evaluate(`fixture.getBasket().some(item=>item.listingId==='key-light')`),false,'A withdrawn listing is not inserted');
   await c.evaluate('fixture.restoreLight()');
   await until(has('Nanlite key light'),'The restored listing returns');
   if(!await c.evaluate(`(${card('Nanlite key light')})?.getAttribute('aria-pressed')==='true'`))await click(card('Nanlite key light'));
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total!==undefined`,'Quote recovers after the listing is restored');
   for(const kind of ['date','quantity','replacement']){
    await c.evaluate('fixture.pauseNextStockRead()');
    await click(exact('Add 1 to kit'));
    await until('fixture.stockReadPaused()',`Final stock read is paused for ${kind}`);
    await c.evaluate(`fixture.changeBasketDuringCheck(${JSON.stringify(kind)})`);
    await wait(200);
    await c.evaluate('fixture.resumeStockRead()');
    await until(`!!document.querySelector('[role="alert"]')`,`${kind} basket change aborts the stale insertion`);
    assert.equal(await c.evaluate(`fixture.getBasket().some(item=>item.listingId==='key-light')`),false,`${kind} cannot add from a stale basket snapshot`);
    await c.evaluate('fixture.restoreBasket()');
    await until(has('Nanlite key light'),`Recommendation returns after ${kind} reset`);
    if(!await c.evaluate(`(${card('Nanlite key light')})?.getAttribute('aria-pressed')==='true'`))await click(card('Nanlite key light'));
    await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.dataset.total!==undefined`,`Quote refreshes after ${kind} reset`);
   }
   await c.evaluate('fixture.changeRatesOnNextQuote({"key-light":55})');
   await click(exact('Add 1 to kit'));
   await until(`!!document.querySelector('[role="alert"]') || fixture.getBasket().length === 3`,'Final price check settles');
   assert.equal(await c.evaluate('fixture.getBasket().length'),2,'A higher final price must wait for the renter to review it');
   const revised=await c.evaluate('fixture.expected("key-light",3)');
   assert.equal(await c.evaluate(`Number(document.querySelector('[data-testid="recommendation-duration-quote"]').dataset.total)`),revised.total,'The renter sees the new authoritative total before confirming');
   assert(await c.evaluate(has('Review the updated price')),'The price change explains why another confirmation is required');
   assert.equal(await c.evaluate(`Number(document.querySelector('[data-testid="recommendation-duration-quote"]').dataset.saving)`),0,'Savings from the previous quote do not carry over to the revised price');
   for(const width of [390,1440]){
    await c.cmd('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:1000,deviceScaleFactor:1,mobile:width===390});
    const proof=await c.evaluate(`(async()=>{
     await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('24px "Space Grotesk"')]);
     const quote=document.querySelector('[data-testid="recommendation-duration-quote"]'),section=quote.closest('section');
     section.querySelector('h2').scrollIntoView({block:'start',behavior:'instant'});
     return {title:document.title,route:location.pathname,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
      bodyFont:getComputedStyle(quote).fontFamily,titleFont:getComputedStyle(section.querySelector('h2')).fontFamily,
      loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))],
      total:Number(quote.dataset.total),notice:section.querySelector('[role="alert"]').innerText};
    })()`);
    assert(proof.title==='DB Cinema rental recommendations'&&proof.route==='/'&&proof.viewport===width&&proof.scrollWidth===width&&proof.total===revised.total&&proof.bodyFont.includes('Inter')&&proof.titleFont.includes('Space Grotesk')&&proof.loaded.includes('Inter')&&proof.loaded.includes('Space Grotesk'),JSON.stringify(proof));
    fs.writeFileSync(`/tmp/dbc-56-price-review-${width}.png`,Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    console.log(JSON.stringify(proof));
   }
   await click(exact('Add 1 to kit'));
   await until(`fixture.getBasket().length===3`,'The server-priced selected item is added to the basket');
   const added=await c.evaluate(`fixture.getBasket().find(item=>item.listingId==='key-light')`);
   const period=await c.evaluate('fixture.period');
   assert.equal(added.end,new Date(Date.parse(period.end+'T00:00:00Z')+86400000).toISOString().slice(0,10),'The chosen extra rental day reaches the new basket line');
   assert.equal(added.total,revised.total,'The basket stores the accepted server-quoted total');
   assert.equal(added.perDay,revised.perDay,'The basket stores the accepted server-quoted daily rate');
   assert.deepEqual(errors,[],'The related-item flow has no React or browser errors');
   console.log('PASS related-item flow: selection, live multi-day quote/savings, extended-date availability fence, explicit revised-price confirmation, and server-priced basket insertion.');
   return;
  }
  if(process.env.DBC_RECOMMENDATION_WINDOW_ONLY==='1'){
   await until(has('Nanlite key light'),'Related lighting item');
   await click(card('Nanlite key light'));
   await until(`!!(${exact('Add 1 to kit')})`,'Selected add-on is ready');
   await click(`document.querySelector('[data-testid="recommendation-day-minus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-rental-days"]')?.innerText==='1 day'`,'Shorter add-on is selected');
   await until(`fixture.discoveryWindows().length>0&&fixture.discoveryWindows().every(window=>window.end===Date.parse(fixture.period.start+'T00:00:00Z'))`,'Discovery uses the shortened end date');
   await click(`document.querySelector('[data-testid="recommendation-day-plus"]')`);
   await click(`document.querySelector('[data-testid="recommendation-day-plus"]')`);
   await until(`document.querySelector('[data-testid="recommendation-rental-days"]')?.innerText==='3 days'`,'Longer add-on is selected');
   await until(`fixture.discoveryWindows().length>0&&fixture.discoveryWindows().every(window=>window.end===Date.parse(fixture.period.end+'T00:00:00Z')+86400000)`,'Discovery uses the lengthened end date');
   await c.evaluate('fixture.setExtensionUnavailable(true)');
   await until(`document.querySelector('[data-testid="recommendation-duration-quote"]')?.innerText.includes('not available')`,'The authoritative selected-item stock check rejects a conflict');
   assert.equal(await c.evaluate('fixture.getBasket().length'),2,'A stock conflict cannot add the option');
   console.log('PASS recommendation discovery tracks adjusted dates and retains the stock gate.');return;
  }
  await c.evaluate(`fixture.patch('key-light',{pricing:{daily:55}})`);await until(`(${card('Nanlite key light')})?.textContent.includes('55/day')`,'Current price replaces original');
  await c.evaluate(`fixture.hold('key-light',20000)`);await until(`!(${card('Nanlite key light')})`,'Hold removes unavailable recommendation');
  for (let attempt = 0; attempt < 250 && !await c.evaluate(`!!(${card('Nanlite key light')})`); attempt++) await wait(100);
  assert(await c.evaluate(`!!(${card('Nanlite key light')})`), 'Hold expires automatically without another database write');
  await c.evaluate(`fixture.spawnLight()`);await until(has('New rental light'),'New inventory enters recommendations');
  await c.evaluate(`fixture.basket('e-body')`);await until(has('Sony FE 90mm'),'Basket camera changes native lens ranking');assert(!await c.evaluate(has('Canon EF 50mm prime')));
  console.log('Live recommendations: price, new inventory, hold expiry and EF/E basket changes passed');await c.evaluate(`fixture.reset();fixture.setMode('chat')`);
  await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Chat with Gaffer'))`);
  await until(`!!document.querySelector('button[aria-label="Close chat"]')`,'Contact chat opens on mobile');
  await new Promise(resolve=>setTimeout(resolve,800));
  await c.evaluate(`document.querySelector('[aria-label="Message Gaffer"]').focus()`);await c.cmd('Input.insertText',{text:'Recommend a kit'});await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until(`document.querySelectorAll('[data-testid="gaffer-recommendation-card"]').length>0`,'Gaffer product cards render in the renter chat');
  await until(`!!document.querySelector('[data-testid="gaffer-recommendation-primary-action"]')`,'Gaffer product actions are ready after their stock check');
  await until(`(()=>{
    const panel=document.querySelector('.gaffer-chat-panel');
    const cards=[...panel.querySelectorAll('[data-testid="gaffer-recommendation-card"]')];
    return [panel,...cards].every(node=>node.getAnimations().every(animation=>
      !['toast-in','card-in'].includes(animation.animationName)||animation.playState==='finished'));
  })()`,'Recommendation entrance animations finish before measuring touch targets');
  const mobileCards=await c.evaluate(`(()=>{const panel=document.querySelector('.chat-panel').getBoundingClientRect(),cards=[...document.querySelectorAll('[data-testid="gaffer-recommendation-card"]')],images=[...document.querySelectorAll('[data-testid="gaffer-product-image-link"] img')];return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,panel:{left:panel.left,right:panel.right},cards:cards.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,text:node.innerText}}),images:images.map(image=>({alt:image.alt,loaded:image.complete&&image.naturalWidth>0,src:image.currentSrc||image.src})),action:!!document.querySelector('[data-testid="gaffer-recommendation-primary-action"]')}})()`);
  assert(mobileCards.scrollWidth<=mobileCards.viewport,`Gaffer product cards do not create mobile page overflow: ${JSON.stringify(mobileCards)}`);assert(mobileCards.cards.length>=2,'More than one product card can be presented in the chat');assert(mobileCards.cards.every(card=>card.left>=mobileCards.panel.left&&card.right<=mobileCards.panel.right),`Every product card fits inside the mobile chat: ${JSON.stringify(mobileCards)}`);assert(mobileCards.images.length>=1&&mobileCards.images.every(image=>image.loaded&&image.alt),`Cards show loaded real listing photos with useful alt text: ${JSON.stringify(mobileCards.images)}`);assert(mobileCards.action,'The primary card action remains visible on mobile');
  const recommendationLayout=await c.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-recommendation-card"]'),title=card.querySelector('a:not([data-testid])'),original=title.textContent;title.textContent='AnExceptionallyLongUnbrokenProfessionalCameraListingNameForTheRental';const bounds=card.getBoundingClientRect(),text=title.getBoundingClientRect(),actions=[...card.querySelectorAll('button')].map(button=>button.getBoundingClientRect().height),result={titleFits:title.scrollWidth<=title.clientWidth+1,titleVisible:title.scrollHeight<=title.clientHeight+1,titleRight:text.right,cardRight:bounds.right,actions};title.textContent=original;return result})()`);
  assert(recommendationLayout.titleFits&&recommendationLayout.titleVisible&&recommendationLayout.titleRight<=recommendationLayout.cardRight&&recommendationLayout.actions.every(height=>height>=44),`Long recommendation titles and 44px actions fit the mobile card: ${JSON.stringify(recommendationLayout)}`);
  await until(`Array.from(document.querySelectorAll('[data-testid="gaffer-recommendation-card"] button')).some(button=>!button.disabled)`,'A recommendation action becomes enabled');
  await c.evaluate(`(()=>{const button=[...document.querySelectorAll('[data-testid="gaffer-recommendation-card"] button')].find(element=>!element.disabled),focusable=[...document.querySelectorAll('a,button,input,textarea,select,[tabindex]')].filter(element=>!element.disabled&&element.tabIndex>=0&&element.getClientRects().length);focusable[focusable.indexOf(button)-1]?.focus()})()`);
  await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});const recommendationFocus=await c.evaluate(`(()=>{const button=document.activeElement;return{active:button?.closest('[data-testid="gaffer-recommendation-card"]')!==null,visible:button?.matches(':focus-visible'),outline:button?getComputedStyle(button).outlineStyle:'none',label:button?.textContent}})()`);assert(recommendationFocus.active&&recommendationFocus.visible&&recommendationFocus.outline!=='none',`Enabled Gaffer recommendation action has visible keyboard focus: ${JSON.stringify(recommendationFocus)}`);
  fs.writeFileSync('/tmp/dbc-gaffer-product-cards-mobile.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const mobilePanel=await c.evaluate(`(()=>{const panel=document.querySelector('.chat-panel').getBoundingClientRect();const close=document.querySelector('button[aria-label="Close chat"]').getBoundingClientRect();return {left:panel.left,right:panel.right,top:panel.top,bottom:panel.bottom,closeLeft:close.left,closeRight:close.right}})()`);
  assert(mobilePanel.left>=0&&mobilePanel.right<=390&&mobilePanel.top>=0&&mobilePanel.bottom<=844&&mobilePanel.closeLeft>=0&&mobilePanel.closeRight<=390,'Mobile chat and its close control fit the viewport');
  fs.writeFileSync('/tmp/dbc-contact-gaffer-mobile.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await c.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});await wait(80);
  const headerControls=await c.evaluate(`(()=>{const header=document.querySelector('.chat-panel header'),clear=header.querySelector('[aria-label="Clear conversation"]'),close=header.querySelector('[aria-label="Close chat"]'),h=header.getBoundingClientRect(),a=clear.getBoundingClientRect(),b=close.getBoundingClientRect();return{width:document.documentElement.scrollWidth,headerRight:h.right,clear:a.toJSON(),close:b.toJSON()}})()`);
  assert(headerControls.width<=320&&headerControls.clear.width>=44&&headerControls.close.width>=44&&headerControls.clear.right<=headerControls.close.left&&headerControls.close.right<=headerControls.headerRight,`Chat header actions stay touch-sized and separate at 320px: ${JSON.stringify(headerControls)}`);
  await c.evaluate(`document.querySelector('[aria-label="Clear conversation"]').focus()`);await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert(await c.evaluate(`(()=>{const button=document.querySelector('[aria-label="Close chat"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Chat close action has visible keyboard focus');
  fs.writeFileSync('/tmp/dbc-contact-gaffer-header-320.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click(`document.querySelector('button[aria-label="Close chat"]')`);assert.equal(await c.evaluate(`!!document.querySelector('.chat-panel')`),false,'Mobile close dismisses chat');
  await c.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Chat with Gaffer'))`);await until(`!!document.querySelector('a[href="/gear/key-light"]')`,'Product cards remain available when chat expands to desktop');await wait(150);
  const desktopCards=await c.evaluate(`(()=>{const panel=document.querySelector('.chat-panel').getBoundingClientRect(),cards=[...document.querySelectorAll('[data-testid="gaffer-recommendation-card"]')];return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,panel:{left:panel.left,right:panel.right},cards:cards.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}}),images:[...document.querySelectorAll('[data-testid="gaffer-product-image-link"] img')].map(image=>({alt:image.alt,loaded:image.complete&&image.naturalWidth>0}))}})()`);
  assert(desktopCards.scrollWidth<=desktopCards.viewport,`Gaffer product cards do not create desktop page overflow: ${JSON.stringify(desktopCards)}`);assert(desktopCards.cards.every(card=>card.left>=desktopCards.panel.left&&card.right<=desktopCards.panel.right),`Every product card fits inside the desktop chat: ${JSON.stringify(desktopCards)}`);assert(desktopCards.images.every(image=>image.loaded&&image.alt),`Desktop cards preserve loaded listing images: ${JSON.stringify(desktopCards.images)}`);fs.writeFileSync('/tmp/dbc-gaffer-product-cards-desktop.png',Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const preferredChatCard = `document.querySelector('a[href="/gear/key-light"]')?.closest('.spot')`;
  const preferredPrimaryAction = `(${preferredChatCard})?.querySelector('[data-testid="gaffer-recommendation-primary-action"]')`;
  const preferredStockRetry = `(${preferredChatCard})?.querySelector('[data-testid="gaffer-retry-stock"]')`;
  await c.evaluate('fixture.setRecommendationFailure(true)');
  await until(`(${preferredChatCard})?.innerText.includes('Stock needs a recheck')`,'A failed stock subscription keeps chat open and shows recheck');
  assert.equal(await c.evaluate(`!(${preferredPrimaryAction})&&!!(${preferredStockRetry})&&! (${preferredStockRetry}).disabled`),true,'A failed stock subscription replaces the add action with an active stock retry');
  await c.evaluate('fixture.setRecommendationFailure(false)');
  await until(`(${preferredChatCard})?.innerText.includes('Available for these dates')`,'A restored stock subscription reopens the verified choice');
  assert.equal(await c.evaluate(`!!(${preferredPrimaryAction})&&! (${preferredPrimaryAction}).disabled`),true,'Fresh stock restores the rental action');
  await c.evaluate(`fixture.patch('key-light',{unavailableDates:['invalid source date']})`);
  await until(`(${preferredChatCard})?.innerText.includes('Stock needs a recheck')`,'An inventory evidence error is visible inside the Gaffer card');
  assert.equal(await c.evaluate(`!(${preferredPrimaryAction})&&!!(${preferredStockRetry})&&! (${preferredStockRetry}).disabled`),true,'Unconfirmed Gaffer stock offers a retry without a basket action');
  assert(await c.evaluate(`document.querySelector('a[href="/gear/spare-light"]')?.closest('.spot')?.innerText.includes('Available for these dates')`),'A checked alternative remains available beside the uncertain listing');
  await c.evaluate(`fixture.patch('key-light',{unavailableDates:[]});fixture.hold('key-light',60000);fixture.patch('spare-light',{pricing:{daily:77}})`);
  await until(`document.querySelector('a[href="/gear/key-light"]')?.closest('.spot')?.innerText.includes('Add request to basket')`,'Unavailable compatible chat choice explains that the request is added to the basket');
  await until(`document.querySelector('a[href="/gear/spare-light"]')?.closest('.spot')?.innerText.includes('£154')`,'Chat alternative price refreshes');
  await c.evaluate(`fixture.basket('e-body')`);await until(`!!document.querySelector('a[href="/gear/e-prime"]')`,'Chat offers native E replacement after basket change');
  await click(`document.querySelector('a[href="/gear/e-prime"]').closest('.spot').querySelector('button')`);await until(`fixture.getBasket().some(i=>i.listingId==='e-prime')`,'Alternative click adds the exact updated item');assert(!await c.evaluate(`fixture.getBasket().some(i=>i.listingId==='ef-prime')`));
  await until(`document.querySelector('a[href="/gear/key-light"]')?.closest('.spot')?.innerText.includes('Add request to basket')`,'Unavailable compatible Gaffer item remains requestable after basket refresh');await click(`document.querySelector('a[href="/gear/key-light"]').closest('.spot').querySelector('button')`);await until(`fixture.getBasket().some(i=>i.listingId==='key-light')`,'Gaffer adds the unavailable listing as a request');
  assert.equal(await c.evaluate('fixture.counts.model'),1,'Inventory/basket changes do not start paid model requests');
  console.log('Live Gaffer: stale stock, alternative price, EF/E basket change and explicit alternative click passed');await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly')`);await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
  assert.equal(await c.evaluate(`[...document.querySelectorAll('[role="option"]')].some(o=>['10:00','17:00'].includes(o.textContent.trim()))`),false,"Assembly date selection leaves exact times for checkout");
  await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
  await until(has('Blackmagic Pocket 6K'),'Assembly choices loaded');
  await c.evaluate(`fixture.setQueryDelay(400);window.assemblyDisappeared=false;window.assemblyObserver=new MutationObserver(()=>{if(![...document.querySelectorAll('section button')].some(b=>b.textContent.includes('Blackmagic Pocket 6K')))window.assemblyDisappeared=true;});window.assemblyObserver.observe(document.body,{childList:true,subtree:true});`);
  await click(card('Blackmagic Pocket 6K'));await wait(200);
  assert.equal(await c.evaluate('window.assemblyDisappeared'),false,'Selecting gear does not blank the choices during a slow inventory refresh');
  await until(`[...document.querySelectorAll('button')].some(b=>/Add 1 to basket/.test(b.textContent)&&!b.disabled)`,'Selected camera refreshes');
  await c.evaluate(`window.assemblyObserver.disconnect();fixture.setQueryDelay(0)`);
  for (const [width,height] of [[320,640],[390,844],[430,932],[768,900]]) {
   await c.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
   await c.evaluate(`(${card('Blackmagic Pocket 6K')}).scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})`);await wait(200);
   const layout=await c.evaluate(`(()=>{const button=${card('Blackmagic Pocket 6K')},rect=button.getBoundingClientRect(),image=button.querySelector('img');return {body:document.documentElement.scrollWidth,viewport:innerWidth,card:{left:rect.left,right:rect.right,width:rect.width},title:button.querySelector('img')?.alt,price:button.innerText,image:{src:image?.currentSrc||image?.src,loaded:!!image?.complete&&image.naturalWidth>0}}})()`);
   assert(layout.body<=width,`Assembly has no horizontal overflow at ${width}px`);assert(layout.card.left>=0&&layout.card.right<=width,`Real listing card fits at ${width}px`);assert(layout.price.includes('£40'),`Real listing price is visible at ${width}px`);assert(layout.title?.includes('Blackmagic Pocket 6K'),`Listing image retains its real-item alt text at ${width}px`);assert(layout.image.loaded,`Listing image loads at ${width}px`);
   assert(await c.evaluate(`[...document.querySelectorAll('button')].some(b=>/Add 1 to basket/.test(b.textContent)&&!b.disabled)`),`Add-to-basket control remains usable at ${width}px`);
   fs.writeFileSync(`/tmp/dbc-assemble-${width}x${height}.png`,Buffer.from((await c.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   console.log(`Assembly ${width}x${height}:`,layout);
  }
  await c.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await click(exact('Next'));await until(`(${card('Canon EF 50mm prime')})?.textContent.includes('Pick')`,'EF assembly lens pick');
  await click(card('Canon EF 50mm prime'));await click(exact('Next'));await click(card('Nanlite key light'));await click(`[...document.querySelectorAll('button')].find(b=>/Review kit|Next/.test(b.textContent)&&!b.disabled)`);
  await until(`[...document.querySelectorAll('button')].some(b=>/Add 3 to basket/.test(b.textContent)&&!b.disabled)`,'Complete valid assembly can be added');
  await c.evaluate(`fixture.patch('key-light',{pricing:{daily:91}})`);await until(has('£182'),'Selected assembly price refreshes');await c.evaluate(`fixture.hold('key-light',60000)`);await wait(250);
  assert.equal(await c.evaluate(`[...document.querySelectorAll('button')].some(b=>/Add 3 to basket/.test(b.textContent)&&!b.disabled)`),true,'A basket selection does not reserve stock; exact availability is checked at checkout');
  assert.equal(await c.evaluate('fixture.getBasket().length'),0,'The selected kit is not added until the renter chooses to add it');
  await c.evaluate(`fixture.release()`);await until(`[...document.querySelectorAll('button')].some(b=>/Add 3 to basket/.test(b.textContent)&&!b.disabled)`,'Restored stock enables the whole kit');
  await c.evaluate(`fixture.patch('key-light',{marketingOnly:true})`);await until(`[...document.querySelectorAll('button')].some(b=>/Add 3 to basket/.test(b.textContent)&&b.disabled)`,'Marketing-only switch blocks a previously selected item');
  assert(!await c.evaluate(`!!(${card('Nanlite key light')})`),'Marketing-only item is removed from choices');
  await c.evaluate(`fixture.patch('key-light',{marketingOnly:false})`);await until(`[...document.querySelectorAll('button')].some(b=>/Add 3 to basket/.test(b.textContent)&&!b.disabled)`,'Returning a listing to rental restores the kit');
  await click(exact('Add 3 to basket'));await until(`fixture.getBasket().length===3`,'The available assembly adds the complete selected kit');
  assert.equal(await c.evaluate('fixture.counts.model'),2,'Assembly stays deterministic after its initial model request');
  await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly-constraint')`);await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
  assert.equal(await c.evaluate(`[...document.querySelectorAll('[role="option"]')].some(o=>['10:00','17:00'].includes(o.textContent.trim()))`),false,"Exact times are deferred to checkout");await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Pick')`,'Exact camera body is the live pick');
  assert(!await c.evaluate(`(${card('Sony FX3 with 24–70mm GM Lens')})?.textContent.includes('Pick')`),'a lens bundle is not the body-only pick');
  await c.evaluate(`fixture.hold('fx3-body',60000)`);
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Time check at checkout')`,'Exact stock status is deferred until checkout');
  assert(!await c.evaluate(`(${card('Sony FX3 with 24–70mm GM Lens')})?.textContent.includes('Pick')`),'a stock change must not replace a body-only request with a lens bundle');
  assert(!await c.evaluate(`(${card('Sony A7 V')})?.textContent.includes('Pick')`),'a stock change must not replace the requested camera model');
  assert.equal(await c.evaluate('fixture.counts.model'),3,'Live stock changes do not rerun the assembly model');
  await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.setMode('assembly-lens-constraint')`);await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
  assert.equal(await c.evaluate(`[...document.querySelectorAll('[role="option"]')].some(o=>['10:00','17:00'].includes(o.textContent.trim()))`),false,"Exact times are deferred to checkout");await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
  await until(`(${card('Blackmagic URSA PL Camera')})?.textContent.includes('Pick')`,'Named PL lens anchors a compatible camera');
  assert(!await c.evaluate(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Pick')`),'an incompatible camera cannot be the pick for the requested lens');
  await click(card('Blackmagic URSA PL Camera'));await click(exact('Next'));
  await until(`(${card('Blazar Remus 45mm PL Lens')})?.textContent.includes('Pick')`,'Requested lens remains the live pick');
  await c.evaluate(`fixture.hold('remus-45',60000)`);
  await until(`(${card('Blazar Remus 45mm PL Lens')})?.textContent.includes('Time check at checkout')`,'Requested lens availability is checked at checkout');
  assert(!await c.evaluate(`(${card('Sony FE 90mm')})?.textContent.includes('Pick')`),'an unrelated lens is not substituted after stock changes');
  assert.equal(await c.evaluate('fixture.counts.model'),4,'The named-lens stock refresh does not rerun the model');
  await c.evaluate(`fixture.reset();fixture.clearBasket();fixture.hold('fx3-body',60000);fixture.setMode('assembly-constraint-empty')`);await click(exact('Interview'));await click(exact('Small crew'));await click(`document.querySelector('button[aria-label="Next month"]')`);await click(exact('20'));await click(exact('21'));
  assert.equal(await c.evaluate(`[...document.querySelectorAll('[role="option"]')].some(o=>['10:00','17:00'].includes(o.textContent.trim()))`),false,"Exact times are deferred to checkout");await click(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Continue'))`);await click(exact('Build my kit'));
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Pick')`,'Requested body remains the recommendation while exact times are pending');
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Time check at checkout')`,'The card labels its pending availability check');
  await c.evaluate(`fixture.release()`);
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Pick')`,'Requested body becomes the pick when stock returns');
  await until(`(${card('Sony FX3 Body Kit')})?.textContent.includes('Time check at checkout')`,'Availability remains pending until exact times are selected');
  assert.equal(await c.evaluate('fixture.counts.model'),5,'Restocking does not rerun the model');
  assert.deepEqual(errors,[]);console.log('PASS native actual React/query integration: new inventory, price changes, expiring holds, EF/E basket edits, stale Gaffer actions and explicit alternatives, and whole-assembly stock fencing; no model reruns or provider writes.');
 }finally{if(c){c.close();await fetch(process.env.DBC_CDP_URL+'/json/close/'+c.tabId).catch(()=>{});}await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
};
if(require.main===module)(async()=>{
 let chrome;
 try {
  if(!process.env.DBC_CDP_URL){
   const {launchHeadlessChrome}=require('./lib/headlessChrome.cjs');
   chrome=(await launchHeadlessChrome());
   process.env.DBC_CDP_URL=`http://127.0.0.1:${chrome.port}`;
  }
  await module.exports();
 } finally { if(chrome) chrome.chrome.kill(); }
})().catch(e=>{console.error(e);process.exitCode=1});
