const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),esbuild=require('esbuild');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8'),connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cameraImage="https://hygglo.imgix.net/products/73d7d0_sony-fx-3-4k-mirrorless-full-frame-cinema-camera-audio-handle-24-70mm-f28-g-master-zoom-lens-set-gmaster-g-master-sony-fx3-fx3-a7siii-a7s-iii-a7-siii-alpha-camera-cannon-nikon-fuji.jpg?cs=strip&fm=pjpg&q=70",lensImage="https://hygglo.imgix.net/fat-llama/products/gmaster-lens-sony-2470mm-f28-21919134.jpeg?cs=strip&fm=pjpg&q=70";
(async()=>{
 const root=path.resolve(__dirname,'..'),entry=`import React from 'react';import{createRoot}from'react-dom/client';import{RentalSwapApproval}from'./src/components/rentals/RentalSwapApproval';const root=createRoot(document.getElementById('root'));window.mountSwap=(swapId,token='fixture-renter')=>root.render(<RentalSwapApproval token={token} bookingId="fixture-booking" swapId={swapId} onReply={()=>window.swapHelp=(window.swapHelp||0)+1}/>);window.mountSwap('fixture-swap');`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQuery=(ref,args)=>{window.queryArgs=args;window.proposal.serverNow??=Date.now();return window.proposal};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useAction=()=>async args=>{window.calls.push(args);if(window.lostAcceptWithStaleRead)throw Error('Failed to fetch');if(window.holdAction)return await new Promise(resolve=>{window.finishAction=resolve});window.proposal={...window.proposal,status:'refund_pending',stockApplied:false};if(window.loseResponse)throw Error('Failed to fetch');return {status:'pending'}};export const useMutation=()=>async args=>{window.declineCalls.push(args);if(window.holdDecline)return new Promise(resolve=>{window.finishDecline=resolve});if(window.missingDeclineReceipt)return {};window.proposal={...window.proposal,status:'declined'};return {declined:true}};`:args.path==='@/lib/pricing'?`export const formatGbp=value=>'£'+value.toFixed(2);`:`export const api={rentalSwapState:{customerProposal:'proposal',customerDecline:'decline'},rentalSwapPayments:{accept:'accept'}};`}));}}]});
 const css=await require('postcss')([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}if(request.url==='/style.css'){response.setHeader('content-type','text/css');return response.end(css.css)}response.setHeader('content-type','text/html');response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#151515;color:#eee"><div id="root"></div><script>window.calls=[];window.declineCalls=[];const removal=location.search.includes("removal"),completed=location.search.includes("completed");window.proposal=removal?{id:"fixture-swap",oldTitle:"Camera",newTitle:"Removed from rental",quantity:2,deltaPence:-1200,restoreCreditPence:300,status:completed?"applied":"awaiting_acceptance",creditsRestored:completed,stockPending:false,expiresAt:Date.now()+60000,changes:[{action:"remove",oldTitle:"Camera",newTitle:"Removed from rental",quantity:2,oldImageSources:[${JSON.stringify(cameraImage)}],newImageSources:[]}],lineRentalTotals:[{lineIndex:0,action:"remove",oldTitle:"Camera",newTitle:null,oldTotalPence:2500,newTotalPence:0}]}:{id:"fixture-swap",oldTitle:"Camera",newTitle:"Lens",quantity:2,deltaPence:-1200,restoreCreditPence:300,status:"awaiting_acceptance",expiresAt:Date.now()+60000,changes:[{action:"replace",oldTitle:"Camera",newTitle:"Lens",quantity:2,oldImageSources:[${JSON.stringify(cameraImage)}],newImageSources:[${JSON.stringify(lensImage)}]}],lineRentalTotals:[{lineIndex:0,action:"replace",oldTitle:"Camera",newTitle:"Lens",oldTotalPence:2500,newTotalPence:1300}]};window.proposal.returnWindows=[{date:Date.UTC(2030,0,30),time:"17:00"}];if(location.search.includes("mixed-returns")){window.proposal.changes.push({...window.proposal.changes[0],oldTitle:"Tripod",newTitle:"Stand"});window.proposal.returnWindows.push({date:Date.UTC(2030,0,31),time:null});}if(new URLSearchParams(location.search).has("state"))window.proposal.status=new URLSearchParams(location.search).get("state");if(["refund_compensating","refunded"].includes(window.proposal.status))Object.assign(window.proposal,{deltaPence:1200,cardDuePence:700,creditAppliedPence:500});</script><script src="/bundle.js"></script>`)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-swap-approval-')),chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;let client;
 try{let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("section[aria-label]")');attempt++)await wait(100);
 assert.deepEqual(await client.evaluate('window.queryArgs'),{token:'fixture-renter',bookingId:'fixture-booking',id:'fixture-swap'});assert.match(await client.evaluate('document.body.textContent'),/2 × Camera/);assert.match(await client.evaluate('document.body.textContent'),/2 × Lens/);assert.match(await client.evaluate('document.body.textContent'),/Refund to original card/);assert.match(await client.evaluate('document.body.textContent'),/−£12.00/);assert.match(await client.evaluate('document.body.textContent'),/Rental subtotal · £25.00/);assert.match(await client.evaluate('document.body.textContent'),/Rental subtotal · £13.00/);assert.match(await client.evaluate('document.body.textContent'),/Change to your rental total/);assert.match(await client.evaluate('document.body.textContent'),/not a separate payment for each item/);assert.doesNotMatch(await client.evaluate('document.body.textContent'),/per-item card (charge|refund)/i);assert.match(await client.evaluate('document.body.textContent'),/Potential credit adjustment/);assert.match(await client.evaluate('document.body.textContent'),/£3.00/);assert.match(await client.evaluate('document.body.textContent'),/Keep current kit/);assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("img[alt$=\\\"listing photo\\\"]")).map(image=>image.getAttribute("src"))'),[cameraImage,lensImage],"Renter sees each original catalog image in the before-and-after card");for(let attempt=0;attempt<50&&!await client.evaluate('Array.from(document.querySelectorAll("img[alt$=\\\"listing photo\\\"]")).every(image=>image.complete&&image.naturalWidth>0)');attempt++)await wait(100);assert.deepEqual(await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="swap-decision-actions"]'),buttons=[...panel.querySelectorAll('button')].map(button=>{const box=button.getBoundingClientRect();return{left:box.left,right:box.right,top:box.top,bottom:box.bottom}});return{inside:buttons.every(box=>box.left>=panel.getBoundingClientRect().left&&box.right<=panel.getBoundingClientRect().right),separated:buttons[0].bottom+1<buttons[1].top}})()`),{inside:true,separated:true},"Mobile decision buttons stack with clear space and remain inside their action area");assert.equal(await client.evaluate('Array.from(document.querySelectorAll("img[alt$=\\\"listing photo\\\"]")).every(image=>image.complete&&image.naturalWidth>0)'),true,"Both actual listing photos load");assert.equal(await client.evaluate('document.querySelector("details")?.open'),false,"The longer payment and timing terms start collapsed");assert.equal(await client.evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("Accept equipment change")).disabled'),true);assert.equal(await client.evaluate('window.calls.length'),0);await client.evaluate('document.querySelector("input[type=checkbox]").click()');await wait(50);assert.equal(await client.evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("Accept equipment change")).disabled'),false);assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false);
 if(process.env.DBC_SWAP_VERIFICATION_GATE_ONLY==='1'){
   await client.evaluate(`window.proposal={...window.proposal,actionBlocked:true};window.mountSwap('fixture-swap')`);
   for(let i=0;i<60&&!await client.evaluate(`document.body.innerText.includes('On hold')`);i++)await wait(30);
   assert.match(await client.evaluate('document.body.innerText'),/On hold/);
   assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="swap-decision-actions"]')`),false);
   await client.evaluate(`window.proposal={...window.proposal,actionBlocked:false};window.mountSwap('fixture-swap')`);
   for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('input[type="checkbox"]')`);i++)await wait(30);
   assert.equal(await client.evaluate(`document.querySelector('input[type="checkbox"]')?.checked`),false,'A restored offer requires fresh acknowledgement');
   assert.equal(await client.evaluate('window.calls.length+window.declineCalls.length'),0);
   console.log('PASS the same equipment proposal gates decisions and resets consent while rental verification is unavailable.');
   return;
 }
 if(process.env.DBC_SWAP_PRICE_DETAILS_ONLY==='1'){
   await client.evaluate(`window.proposal.lineRentalTotals[0].oldTitle="Sony " + "LongManufacturerReference".repeat(4);window.proposal.lineRentalTotals[0].newTitle="Replacement " + "LongKitReference".repeat(5);document.querySelector('input[type=checkbox]').click()`);
   await wait(100);
   await client.evaluate(`document.querySelector('[data-testid="swap-price-details"]').closest('details').open=true`);
   for(const [width,height] of [[320,420],[390,460],[768,540],[1280,720]]){
     await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
     const layout=await client.evaluate(`(()=>{
       const details=document.querySelector('[data-testid="swap-price-details"]'),disclosure=details.closest('details');
       disclosure.scrollIntoView({block:'center',behavior:'instant'});
       const box=disclosure.getBoundingClientRect();
       const text=[...details.querySelectorAll('p')].filter(row=>row.textContent.includes('Long')).map(row=>{
         const range=document.createRange();range.selectNodeContents(row);
         return [...range.getClientRects()].every(fragment=>fragment.left>=box.left&&fragment.right<=box.right+1);
       });
       return {detailsFit:details.scrollWidth<=details.clientWidth+1,text,amounts:details.innerText,currentDecisionDisabled:document.querySelector('[data-testid="swap-decision-actions"] button').disabled};
     })()`);
     fs.writeFileSync(`/tmp/dbc-swap-price-details-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
     assert(layout.detailsFit&&layout.text.length===2&&layout.text.every(Boolean),`The full equipment references fit inside the price disclosure at ${width}×${height}: ${JSON.stringify(layout)}`);
     assert.match(layout.amounts,/£25\.00[\s\S]*£13\.00/);
     assert.equal(layout.currentDecisionDisabled,true,'Opening the price breakdown does not agree to the proposal');
   }
   assert.equal(await client.evaluate('window.calls.length+window.declineCalls.length'),0,'Reading the price breakdown makes no writes');
   console.log('PASS long equipment price detail text and amounts fit all four short viewports.');
   return;
 }
 const layoutFocus=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-swap-approval"]'),pair=card.querySelector('[data-testid="swap-equipment-comparison"]'),proposed=card.querySelector('[data-testid="swap-proposed-equipment"]'),items=pair.querySelectorAll('img'),bounds=proposed.getBoundingClientRect();return {feature:bounds.width>items[0].getBoundingClientRect().width,contain:[...items].every(img=>getComputedStyle(img).objectFit==='contain'),outerFits:card.scrollWidth<=card.clientWidth+1}})()`);
 assert.deepEqual(layoutFocus,{feature:true,contain:true,outerFits:true},'The proposed equipment is featured while both full listing photos remain within the phone card');
 assert.match(await client.evaluate('document.body.textContent'),/Potential credit adjustment/,'Pending credit is not presented as already restored');
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Accept equipment change')).length`),1,'A proposal has one primary accept action');
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).filter(button=>button.textContent.includes('Keep current kit')).length`),1,'A proposal has one decline action');
 assert.match(await client.evaluate(`document.querySelector('[data-testid="swap-original-return"]').innerText`),/30 Jan 2030 · 17:00 London time/);
 const actionOrder = await client.evaluate(`[...document.querySelectorAll('[data-testid="swap-decision-actions"] button')].map(button=>button.textContent)`);
 assert.match(actionOrder[0], /Accept equipment change/);
 assert.equal(actionOrder[1], 'Keep current kit');
 assert.equal(await client.evaluate(`document.querySelector('[data-testid="swap-price-details"]').closest('details').open`),false,'Per-item arithmetic stays collapsed until requested');
 assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-swap-approval"]').textContent`),/Your current kit stays booked until the change completes\./,'The short pending summary explains the outcome once');
 assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Review the change and price below/,'The introductory prompt does not repeat the visible price and decision controls');
 assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Your existing rental dates stay the same\./,'Collapsed details do not repeat the visible pending-state date notice');
 const fontBytes=fs.readFileSync(path.join(root,'public/fonts/83afe278b6a6bb3c-s.p.2bn3s6zvc0dyp.woff2')).toString('base64');
 await client.evaluate(`(()=>{const style=document.createElement('style');style.textContent='@font-face{font-family:Inter;src:url(data:font/woff2;base64,${fontBytes}) format("woff2");font-weight:100 900}body{font-family:Inter,sans-serif}';document.head.append(style)})()`);await client.evaluate(`document.fonts.ready`);
 assert.equal(await client.evaluate('location.pathname'),'/','explicit local swap fixture route');assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-swap-approval"]')).fontFamily`),/Inter/,'site sans role');assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`),true,'vendored font loaded');
 let fullSize=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;fs.writeFileSync('/tmp/dbc-swap-card-mobile-full.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fullSize.height),scale:1}})).data,'base64'));
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(100);assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,'The equipment-change card does not overflow a 390px phone');assert.equal(await client.evaluate(`(()=>{const card=document.querySelector('[data-testid=\"rental-swap-approval\"]');return !!card&&card.getBoundingClientRect().right<=innerWidth&&card.querySelectorAll('img[alt$=\"listing photo\"]').length===2})()`),true,'The before-and-after listing photos stay inside the renter card at 390px');fs.writeFileSync('/tmp/dbc-swap-card-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(100);assert.equal(await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="swap-decision-actions"]'),buttons=[...panel.querySelectorAll('button')].map(button=>button.getBoundingClientRect());return buttons.length===2&&buttons[1].top-buttons[0].bottom>=8&&buttons.every(box=>Math.abs(box.left-panel.getBoundingClientRect().left)<=1&&Math.abs(box.right-panel.getBoundingClientRect().right)<=1)})()`),true,"Desktop uses the reference’s two stacked full-width decisions");fullSize=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;fs.writeFileSync('/tmp/dbc-swap-card-desktop-full.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:1280,height:Math.ceil(fullSize.height),scale:1}})).data,'base64'));await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await wait(100);
 assert.match(await client.evaluate('document.body.textContent'),/Accept equipment change & request refund/,'The decision makes the refund action explicit');
 await client.evaluate(`window.proposal.deltaPence=1200;document.querySelector('input[type=checkbox]').click()`);await wait(50);
 assert.match(await client.evaluate('document.body.textContent'),/Accept equipment change & pay/,'A charge is explicit before acceptance');
 assert.match(await client.evaluate(`document.querySelector('[data-testid="swap-funding-terms"]').textContent`),/secure Stripe checkout for the card payment/i,'Card-only terms explain checkout');
 await client.evaluate(`window.proposal.availableAccountCreditPence=500;document.querySelector('input[type=checkbox]').click()`);await wait(50);
 await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);await wait(50);
 assert.match(await client.evaluate(`document.querySelector('[data-testid="swap-funding-terms"]').textContent`),/credit is reserved.*remaining balance.*Stripe checkout/i,'Mixed funding distinguishes reserved credit and card checkout');
 await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);await wait(50);
 await client.evaluate(`window.proposal.availableAccountCreditPence=1200;document.querySelector('input[type=checkbox]').click()`);await wait(50);
 assert.match(await client.evaluate('document.body.textContent'),/Accept equipment change & use credit/,'Fully credit-funded changes do not imply a card payment');
 assert.match(await client.evaluate(`document.querySelector('[data-testid="swap-funding-terms"]').textContent`),/credit covers the change.*No card payment is needed/i,'Full-credit terms do not promise Stripe checkout');
 assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="swap-funding-terms"]').textContent`),/Stripe/i);
 assert.equal(await client.evaluate('window.calls.length'),0,'Changing the funding choice never submits the proposal');
 await client.evaluate(`window.proposal.availableAccountCreditPence=0;document.querySelectorAll('input[type=checkbox]')[1].click()`);await wait(50);
 const exhaustedCredit = await client.evaluate(`(() => {
   const label=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Use account credit'));
   return { selected:label?.querySelector('input')?.checked, copy:label?.innerText };
 })()`);
 assert.equal(exhaustedCredit.selected,true,'A depleted balance keeps the selected funding choice visible and removable');
 assert.match(exhaustedCredit.copy,/No credit available.*£12\.00 by card/s);
 for (const width of [320,1280]) {
   await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
   const fits=await client.evaluate(`(() => {
     const label=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Use account credit'));
     label.scrollIntoView({block:'center',behavior:'instant'});
     const bounds=label.getBoundingClientRect();
     return bounds.height>=44&&bounds.right<=innerWidth&&label.scrollWidth<=label.clientWidth;
   })()`);
   assert(fits,`${width}px fits the changed funding option and its touch target`);
   fs.writeFileSync(`/tmp/dbc-swap-credit-exhausted-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
 }
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);await wait(50);
 assert.equal(await client.evaluate(`[...document.querySelectorAll('label')].some(label=>label.textContent.includes('Use account credit'))`),false);
 await client.evaluate(`window.proposal.availableAccountCreditPence=500;document.querySelector('input[type=checkbox]').click()`);await wait(50);
 await client.evaluate(`window.proposal.deltaPence=0;document.querySelectorAll('input[type=checkbox]')[1].click()`);await wait(50);
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Accept equipment change')).textContent`),'Accept equipment change','An even exchange promises neither payment nor refund');
 await client.evaluate(`window.proposal.deltaPence=-1200;window.proposal.availableAccountCreditPence=0;document.querySelector('input[type=checkbox]').click()`);await wait(50);
 await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 for(const label of ['Keep current kit','Accept equipment change'])assert(await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(element=>element.textContent.includes(${JSON.stringify(label)}));button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'&&button.getBoundingClientRect().height>=44})()`),`${label} is touch-sized and shows keyboard focus`);
 await client.evaluate(`window.proposal.changes[0].oldTitle='Sony cinema camera kit with full frame sensor and professional accessories';window.proposal.changes[0].newTitle='Sony cinema camera kit with a substantially longer replacement listing title';document.querySelector('input[type=checkbox]').click()`);await wait(60);
 const longNames=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-swap-approval"]'),items=[...card.querySelectorAll('article p')].filter(element=>element.textContent.includes('cinema camera kit'));return{overflow:document.documentElement.scrollWidth>innerWidth,items:items.map(element=>({text:element.innerText,clamp:getComputedStyle(element).webkitLineClamp,scrollHeight:element.scrollHeight,clientHeight:element.clientHeight}))}})()`);
 assert(!longNames.overflow&&longNames.items.length===2&&longNames.items.every(item=>item.clamp==='none'&&item.scrollHeight<=item.clientHeight+1),`Long item titles remain visible without overflowing: ${JSON.stringify(longNames)}`);
 const photoComparison=await client.evaluate(`(() => {
   const card=document.querySelector('[data-testid="rental-swap-approval"]');
   const pair=card.querySelector('[data-testid="swap-equipment-comparison"]');
   const [current,arrow,proposed]=pair.children;
   const rect=node=>node.getBoundingClientRect();
   const [first,second]=[current,proposed].map(item=>rect(item.querySelector('img')));
   const aligned=Math.abs(first.top-second.top)<1&&first.height===second.height
     && rect(current.querySelector('p')).bottom<=first.top&&rect(proposed.querySelector('p')).bottom<=second.top;
   const clear=rect(arrow).left>=rect(current).right&&rect(arrow).right<=rect(proposed).left;
   const originalWidth=card.style.width;
   card.style.width='214px';
   const stacked=rect(proposed).top>=rect(arrow).bottom&&rect(arrow).top>=rect(current).bottom
     && Math.abs(rect(current).left-rect(proposed).left)<1&&card.scrollWidth<=card.clientWidth+1;
   card.style.width=originalWidth;
   return {aligned,clear,stacked};
 })()`);
 assert.deepEqual(photoComparison,{aligned:true,clear:true,stacked:true},'Before and after photos share their top edge at 320px and stack cleanly in a narrow embedded chat card');
 await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);await wait(60);
 await client.evaluate('document.querySelector("summary").click()');assert.equal(await client.evaluate('document.querySelector("details")?.open'),true,"The full rental terms can be expanded");await client.evaluate('document.querySelector("summary").click()');const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-swap-approval-320.png',Buffer.from(screenshot.data,'base64'));await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(80);assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,"The renter card fits desktop width");const desktopScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-swap-approval-desktop.png',Buffer.from(desktopScreenshot.data,'base64'));await client.evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("Accept equipment change")).click()');await wait(100);assert.deepEqual(await client.evaluate('window.calls[0]'),{token:'fixture-renter',id:'fixture-swap',expectedDeltaPence:-1200,confirmed:true,useAccountCredit:false});assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/being processed/);assert.match(await client.evaluate('document.body.textContent'),/equipment has not changed yet/);
 const accelerateAcknowledgement = () => client.evaluate(`(() => {
   const schedule=window.setTimeout.bind(window);
   window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
 })()`);
 if (process.env.DBC_SWAP_PAYMENT_DEADLINE_ONLY === '1') {
   const card = `document.querySelector('[data-testid="rental-swap-approval"]')`;
   const payment = `[...${card}.querySelectorAll('button')].find(button=>button.textContent.includes('Continue to secure payment'))`;
   for (const [width, state] of [[320,'accepted'],[1280,'awaiting_payment']]) {
     await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
     await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?state=${state}`});
     for(let i=0;i<80&&!await client.evaluate(`!!${card}`);i++)await wait(30);
     await client.evaluate(`window.proposal={...window.proposal,deltaPence:1200,cardDuePence:1200,expiresAt:Date.now()+1600};window.mountSwap('fixture-swap');`);
     for(let i=0;i<50&&!await client.evaluate(`!!(${payment})`);i++)await wait(25);
     assert(await client.evaluate(`!!(${payment})`),'An open card payment remains available before expiry');
     await client.evaluate(`window.holdAction=true;(${payment}).click()`);
     for(let i=0;i<80&&!await client.evaluate(`${card}.innerText.includes('Payment window ended')`);i++)await wait(30);
     assert.match(await client.evaluate(`${card}.innerText`),/Payment window ended/,'An open chat removes the active action at the server payment deadline');
     assert.doesNotMatch(await client.evaluate(`${card}.innerText`),/Continue to secure payment|due by card/);
     await client.cmd('Network.enable');
     await client.cmd('Network.setBlockedURLs',{urls:['https://checkout.stripe.com/*']});
     const attemptedNavigations=[];
     const off=client.on(event=>{if(event.method==='Network.requestWillBeSent'&&event.params.request.url.startsWith('https://checkout.stripe.com/'))attemptedNavigations.push(event.params.request.url)});
     await client.evaluate(`window.finishAction({url:'https://checkout.stripe.com/c/pay/cs_test_expired_swap'})`);
     await wait(100);
     assert.equal(attemptedNavigations.length,0,'A pending action cannot navigate after its equipment payment window expires');
     off();
     assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`),'The expired payment card fits the viewport');
     fs.writeFileSync(`/tmp/dbc-swap-payment-window-ended-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
     await client.evaluate(`window.proposal={...window.proposal,status:'refund_pending',deltaPence:-1200,cardDuePence:0};window.mountSwap('fixture-swap');`);
     await wait(50);
     assert.match(await client.evaluate(`${card}.innerText`),/Continue equipment change and refund/,'An already accepted refund may still reconcile after the card payment window');
   }
   console.log('PASS renter swap payment deadline for accepted and awaiting-payment chat cards at 320 and 1280 px.');
   return;
 }
 if (process.env.DBC_SWAP_PRICE_CONSENT_ONLY === '1') {
   const decision = '[data-testid="swap-decision-actions"] button:first-child';
   const consent = 'input[type=checkbox]';
   await client.evaluate(`window.proposal = {...window.proposal,status:'awaiting_acceptance',deltaPence:1200,serverNow:Date.now(),expiresAt:Date.now()+60000};window.mountSwap('price-consent')`);
   for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
   await client.evaluate(`window.calls=[];document.querySelector(${JSON.stringify(consent)}).click()`);
   await wait(50);
   assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(decision)}).disabled`),false);
   await client.evaluate(`window.proposal = {...window.proposal,deltaPence:1700,serverNow:Date.now(),expiresAt:Date.now()+60000};window.mountSwap('price-consent')`);
   for(let i=0;i<80&&!await client.evaluate(`document.body.textContent.includes('£17.00')&&!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
   assert.match(await client.evaluate('document.body.textContent'),/£17\.00/);
   assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(consent)}).checked`),false);
   assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(decision)}).disabled`),true);
   await client.evaluate(`document.querySelector(${JSON.stringify(decision)}).click()`);
   assert.equal(await client.evaluate('window.calls.length'),0);
   await client.evaluate(`document.querySelector(${JSON.stringify(consent)}).click()`);
   await wait(50);
   await client.evaluate(`window.holdAction=true;document.querySelector(${JSON.stringify(decision)}).click()`);
   for(let i=0;i<80&&!await client.evaluate('window.calls.length');i++)await wait(30);
   assert.deepEqual(await client.evaluate('window.calls.map(call=>call.expectedDeltaPence)'),[1700]);
   await client.evaluate(`window.proposal = {...window.proposal,deltaPence:1900};window.mountSwap('price-consent')`);
   for(let i=0;i<80&&!await client.evaluate(`document.body.textContent.includes('£19.00')`);i++)await wait(30);
   await client.evaluate(`window.finishAction({status:'applied'});window.holdAction=false`);
   for(let i=0;i<80&&!await client.evaluate(`document.body.textContent.includes('price changed while confirmation was pending')`);i++)await wait(30);
   assert.match(await client.evaluate('document.body.textContent'),/price changed while confirmation was pending/);
   assert.doesNotMatch(await client.evaluate('document.body.textContent'),/decision has been recorded/);
   console.log('PASS revised swap pricing requires fresh consent before accepting.');
   return;
 }
 if (process.env.DBC_SWAP_ACCEPT_CHOICE_RETRY_ONLY === '1') {
   const accept = label => client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes(${JSON.stringify(label)})).click()`);
   for (const width of [320,1280]) {
     await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
     await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?retry-choice=${width}`});
     for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
     await client.evaluate(`window.proposal={...window.proposal,deltaPence:1200,availableAccountCreditPence:500};window.mountSwap('fixture-swap')`);
     for(let i=0;i<80&&await client.evaluate(`document.querySelectorAll('input[type=checkbox]').length!==2`);i++)await wait(30);
     await accelerateAcknowledgement();
     await client.evaluate(`document.querySelectorAll('input[type=checkbox]')[0].click();document.querySelectorAll('input[type=checkbox]')[1].click();window.holdAction=true`);
     await accept('Accept equipment change');
     for(let i=0;i<80&&!await client.evaluate(`document.body.textContent.includes('Retry equipment confirmation')`);i++)await wait(30);
     const state=await client.evaluate(`({locked:[...document.querySelectorAll('input[type=checkbox]')].every(input=>input.disabled),choices:[...document.querySelectorAll('button')].map(button=>[button.textContent.trim(),button.disabled]),status:document.querySelector('[role=status]')?.innerText})`);
     assert.equal(state.locked,true,'Unconfirmed acceptance locks the original selections');
     assert(state.choices.some(([label,disabled])=>label==='Keep current kit'&&disabled),'A stale result cannot offer contradictory decline');
     assert.match(state.status,/same payment choice/i);
     await client.evaluate('window.finishAction({status:"applied"});window.holdAction=false');
     assert.match(await client.evaluate(`document.querySelector('[role=status]')?.innerText`),/same payment choice/i,'A late response cannot change a timed-out decision');
     await accept('Retry equipment confirmation');
     await wait(100);
     const calls=await client.evaluate('window.calls');
     assert.equal(calls.length,2);
     assert.deepEqual(calls[0],calls[1],'Retry keeps the original proposed difference and account credit choice');
     assert.equal(calls[0].useAccountCredit,true);
   }
   console.log('PASS renter swap retry preserves accepted terms and original credit choice.');
   return;
 }
 if (process.env.DBC_SWAP_ACCEPT_RECEIPT_ONLY === '1') {
   for (const width of [320,1280]) {
     await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
     const url=`http://127.0.0.1:${server.address().port}/?accept-receipt=${width}`;
     await client.cmd('Page.navigate',{url});
     const accept='[data-testid="swap-decision-actions"] button:first-child';
     for(let i=0;i<100&&!await client.evaluate(`location.href===${JSON.stringify(url)}&&!!document.querySelector(${JSON.stringify(accept)})`);i++)await wait(30);
     await client.evaluate(`window.holdAction=true;document.querySelector('input[type=checkbox]').click()`);
     await wait(50);
     await client.evaluate(`const control=document.querySelector(${JSON.stringify(accept)});control.focus();control.click()`);
     for(let i=0;i<100&&!await client.evaluate('typeof window.finishAction==="function"');i++)await wait(30);
     await client.evaluate('window.finishAction({status:"pending"})');
     await wait(100);
     assert.equal(await client.evaluate('window.proposal.status'),'awaiting_acceptance','The fixture delays the subscription after the server acknowledges');
     assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="swap-decision-actions"]')`),false,'Acknowledged acceptance no longer offers a contradictory decision');
     const receipt=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-swap-approval"]'),notice=card.querySelector('[role=status]');notice?.scrollIntoView({block:'center'});return {text:notice?.innerText,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
     assert.match(receipt.text,/being processed/i);
     assert.equal(receipt.overflow,false);
     fs.writeFileSync(`/tmp/dbc-swap-acceptance-receipt-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
     await client.evaluate(`window.proposal={...window.proposal,status:'applied',stockPending:false,creditsRestored:true};window.mountSwap('fixture-swap')`);
     await wait(50);
     const completed=await client.evaluate(`document.querySelector('[data-testid="rental-swap-approval"]').innerText`);
     assert.match(completed,/Updated[\s\S]*Your equipment change is complete/i);
     assert.match(completed,/Credit adjustment applied/);
     assert.doesNotMatch(completed,/Decision recorded|being processed/);
   }
   console.log('PASS acknowledged equipment change hides contradictory controls while the renter subscription catches up.');
   return;
 }
 if (process.env.DBC_SWAP_DECLINE_RECEIPT_ONLY === '1') {
   const decide = label => client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(label)}).click()`);
   for (const width of [320,1280]) {
     await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
     await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?decline-receipt=${width}`});
     for(let i=0;i<80&&!await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Keep current kit')`);i++)await wait(30);
     await accelerateAcknowledgement();
     await client.evaluate(`document.querySelector('input[type=checkbox]').click();window.holdDecline=true`);
     await decide('Keep current kit');
     await wait(250);
     assert.match(await client.evaluate(`document.querySelector('[role=status]')?.innerText??''`),/couldn’t confirm|couldn't confirm/i,
       'An incomplete decline response must not claim the renter declined');
     const acceptance=await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept equipment change'))?.disabled`);
     assert.equal(acceptance,true,'Acceptance is blocked until the decline has been reconciled');
     await client.evaluate(`window.firstDeclineReceipt=window.finishDecline;window.holdDecline=${width===320}`);
     if(width===1280)await decide('Retry decline');
     await client.evaluate('window.firstDeclineReceipt({declined:true})');
     if(width===320){
       for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[role=status]')?.innerText.includes('Change declined')`);i++)await wait(30);
     }
     await wait(100);
     assert.deepEqual(await client.evaluate('window.declineCalls'),(width===320?[0]:[0,1]).map(()=>({token:'fixture-renter',id:'fixture-swap'})));
     assert.equal(await client.evaluate('window.calls.length'),0,'Decline recovery never starts payment or refund');
     assert.match(await client.evaluate(`document.querySelector('[role=status]')?.innerText??''`),/Change declined/);
   }
   console.log('PASS renter equipment decline survives incomplete receipts without allowing contradictory acceptance.');
   return;
 }
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Keep current kit"))');attempt++)await wait(100);assert.equal(await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Keep current kit"))'),true,"The proposal is rendered before the renter declines");await client.evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("Keep current kit")).click()');await wait(100);assert.deepEqual(await client.evaluate('window.declineCalls[0]'),{token:'fixture-renter',id:'fixture-swap'});assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/Change declined/);assert.match(await client.evaluate('document.body.textContent'),/Your existing kit and rental dates stay the same/);
 assert.doesNotMatch(await client.evaluate('document.body.textContent'),/(?:Potential credit adjustment|Credit adjustment applied)/,'A declined offer must not promise credit');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Keep current kit"))');attempt++)await wait(100);
 await client.evaluate(`(()=>{const stale=window.proposal;Object.defineProperty(window,'proposal',{configurable:true,get:()=>stale,set:()=>{}});Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Keep current kit')).click()})()`);await wait(100);
 assert.equal(await client.evaluate(`window.proposal.status`),'awaiting_acceptance','The reactive subscription is deliberately stale');
 assert.match(await client.evaluate(`document.body.textContent`),/Decision recorded/,'The card acknowledges the successful decision while subscription catches up');
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>/Accept equipment change|Keep current kit/.test(button.textContent))`),false,'Neither decision can be repeated after a successful decline with stale data');
 assert.doesNotMatch(await client.evaluate(`document.body.textContent`),/Potential credit adjustment/,'A stale declined proposal cannot advertise a potential credit');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?removal=pending`});for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("[data-testid=renter-equipment-removal]")');attempt++)await wait(100);assert.match(await client.evaluate('document.querySelector("[data-testid=renter-equipment-removal]")?.textContent??document.body.textContent'),/Stays on your rental until the change completes/);assert.match(await client.evaluate('document.querySelector("[data-testid=renter-equipment-removal]")?.textContent??document.body.textContent'),/New subtotal · £0.00/);assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("img[alt$=\\\"listing photo\\\"]")).map(image=>image.getAttribute("src"))'),[cameraImage],"Pending removal shows only the actual outgoing item's photo; no blank replacement image");
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?mixed-returns=1`});
 for(let attempt=0;attempt<80&&!await client.evaluate(`location.search==='?mixed-returns=1'&&document.querySelectorAll('[data-testid="rental-swap-approval"] article').length===2`);attempt++)await wait(50);
 const mixedReturns=await client.evaluate(`({shared:!!document.querySelector('[data-testid="swap-original-return"]'),items:[...document.querySelectorAll('[data-testid="rental-swap-approval"] article')].map(item=>item.innerText)})`);
 assert.equal(mixedReturns.shared,false,'Mixed returns must not become one shared deadline');
 assert.match(mixedReturns.items[0],/30 Jan 2030 · 17:00 London time/);
 assert.match(mixedReturns.items[1],/31 Jan 2030/);
 assert.doesNotMatch(mixedReturns.items[1],/17:00/,'A date-only historical line does not inherit another item’s time');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?removal=completed`});for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("[data-testid=renter-equipment-removal]")');attempt++)await wait(100);assert.match(await client.evaluate('document.querySelector("[data-testid=renter-equipment-removal]")?.textContent??document.body.textContent'),/Removed from this rental/);assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("img[alt$=\\\"listing photo\\\"]")).map(image=>image.getAttribute("src"))'),[cameraImage],"Completed removal has no duplicate or empty listing photo");
 assert.match(await client.evaluate('document.body.textContent'),/Credit adjustment applied/,'The completed receipt reports the applied adjustment');
 assert.match(await client.evaluate('document.body.textContent'),/may reduce credit debt before adding available credit/i,'The adjustment is not represented as necessarily spendable');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<50&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Accept equipment change"))');attempt++)await wait(100);
 await client.evaluate(`window.proposal={...window.proposal,id:'fast-clock-swap',serverNow:Date.now()};const original=Date.now;Date.now=()=>original()+86400000;window.mountSwap('fast-clock-swap')`);await wait(100);
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Accept equipment change'))`),true,'a phone clock one day fast does not hide a server-current proposal');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<50&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Accept equipment change"))');attempt++)await wait(100);
 await client.evaluate(`window.proposal.expiresAt=Date.now()+250;document.querySelector('input[type=checkbox]').click()`);await wait(500);
 assert.match(await client.evaluate('document.body.textContent'),/This offer has expired/,'an open card updates automatically at its expiry');
 assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>/Accept equipment change|Keep current kit/.test(button.textContent))`),false,'expiry removes both decision actions');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<50&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Accept equipment change"))');attempt++)await wait(100);
 await client.evaluate(`document.querySelector('input[type=checkbox]').click();const originalNow=Date.now;Date.now=()=>originalNow()+120000;document.dispatchEvent(new Event('visibilitychange'))`);await wait(100);
 const expired=await client.evaluate(`({text:document.body.textContent,buttons:[...document.querySelectorAll('button')].map(button=>button.textContent),calls:window.calls.length,declines:window.declineCalls.length})`);
 assert.match(expired.text,/This offer has expired/,'an idle or backgrounded card refreshes its deadline without a server update');
 await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Message the team').click()`);
 assert.equal(await client.evaluate('window.swapHelp'),1,'Expired offer opens the current conversation composer');
 assert.doesNotMatch(expired.text,/(?:Potential credit adjustment|Credit adjustment applied)/,'An expired offer does not imply a credit restoration');
 assert(!expired.buttons.some(text=>/Accept equipment change|Keep current kit/.test(text)),'expired offers cannot be acted upon from the card');
 assert.equal(expired.calls+expired.declines,0,'expiry does not submit a decision');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
 for(let attempt=0;attempt<50&&!await client.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Accept equipment change"))');attempt++)await wait(100);
 await client.evaluate(`window.loseResponse=true;document.querySelector('input[type=checkbox]').click();Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Accept equipment change')).click()`);await wait(100);
 assert.equal(await client.evaluate('window.proposal.status'),'refund_pending','The change may have reached the server before its response was lost');
 assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'),/couldn't confirm.*before trying again/i);
 assert.doesNotMatch(await client.evaluate('document.querySelector("[role=status]").textContent'),/stay in place|try again\.$/i,'A lost response must not assert the old rental state or encourage a blind retry');
 for (const [state, expected] of [['awaiting_payment',/£7\.00 due by card/],['applied',/£7\.00 paid by card/],['refunded',/Refund sent to original card/],['expired',/£7\.00 quoted card portion/]]) {
   await client.evaluate(`window.proposal={...window.proposal,id:'card-'+${JSON.stringify(state)},status:${JSON.stringify(state)},deltaPence:1200,cardDuePence:700,creditAppliedPence:500,stockPending:false};window.mountSwap('card-'+${JSON.stringify(state)})`);await wait(50);
   const cardText=await client.evaluate(`document.querySelector('[data-testid="swap-card-portion"]').textContent`);
   assert.match(cardText,expected,`${state} must describe the actual card payment stage`);
   if(state!=='awaiting_payment')assert.doesNotMatch(cardText,/due by card/,`${state} cannot be presented as an unpaid demand`);
 }
 for (const state of ['expired','withdrawn','declined','refunded','refund_compensating']) {
   await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?state=${state}`});
   for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("section[aria-label]")');attempt++)await wait(100);
   assert.doesNotMatch(await client.evaluate('document.body.textContent'),/(?:Potential credit adjustment|Credit adjustment applied)/,`${state} does not promise a proposed credit adjustment`);
   if(state==='refund_compensating'){
     const card=await client.evaluate(`({text:document.querySelector('[data-testid="rental-swap-approval"]').innerText,actions:!!document.querySelector('[data-testid="swap-decision-actions"]')})`);
     assert.match(card.text,/Returning the extra payment/i,'A compensating refund has its own renter-facing status');
     assert.match(card.text,/original equipment stays booked/i);
     assert.match(card.text,/returning to original card/i);
     assert.doesNotMatch(card.text,/Additional payment|due by card/i);
     assert.doesNotMatch(card.text,/continue below|change is complete/i,'A compensating refund gives no phantom action or completion');
     assert.equal(card.actions,false);
     assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,'The refund notice and proposal remain within the viewport');
     await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});await wait(100);
     assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,'The refund notice fits a 320px phone');
     for(let attempt=0;attempt<30&&!await client.evaluate(`[...document.querySelectorAll('img[alt$="listing photo"]')].every(image=>image.complete&&image.naturalWidth>0)`);attempt++)await wait(100);
     const size=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;
     const image=await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(size.height),scale:1}});
     fs.writeFileSync('/tmp/dbc-swap-refund-processing-320.png',Buffer.from(image.data,'base64'));
   }
   if (state==='refund_compensating'||state==='refunded') {
     for (const width of [320,1440]) {
       await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
       const result=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-swap-approval"]');return {text:card.innerText,credit:card.querySelector('[data-testid="swap-compensation-credit"]')?.innerText,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
       assert.match(result.text,/Equipment change not applied/);
       assert.match(result.text,/£7\.00/,'Only the actual card tender can be refunded');
       assert.doesNotMatch(result.text,/£12\.00|Additional payment|due by card/);
       assert.match(result.credit,state==='refunded'?/£5\.00 in account credit released/:/£5\.00 in account credit will be released/);
       assert.equal(result.overflow,false);
       fs.writeFileSync(`/tmp/dbc-swap-compensation-${state}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
     }
   }
   if(state==='withdrawn'){const text=await client.evaluate('document.body.textContent');assert.match(text,/Withdrawn/);assert.match(text,/This offer was withdrawn/);assert.doesNotMatch(text,/This offer has expired/);}
   if(state==='declined'){const text=await client.evaluate('document.body.textContent');assert.match(text,/This offer did not change your rental|It did not change your rental/);assert.doesNotMatch(text,/Your existing kit and rental dates stay the same/);}
 }
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?state=review`});
 for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("section[aria-label]")');attempt++)await wait(100);
 assert.match(await client.evaluate('document.body.textContent'),/Potential credit adjustment/,'Review does not imply the adjustment is completed');
 for (const state of ['accepted','refund_pending']) {
   await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?state=${state}`});
   for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("section[aria-label]")');attempt++)await wait(100);
   assert.match(await client.evaluate('document.body.textContent'),/Continue equipment change and refund/,`${state} describes that resuming can process a refund`);
   assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Check progress/,`${state} does not imply a read-only status check`);
   assert.equal(await client.evaluate('window.calls.length'),0,'Viewing the proposal does not resume its settlement');
 }
 await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Continue equipment change and refund')).click()`);await wait(100);
 assert.equal(await client.evaluate('window.calls.length'),1,'The explicitly labelled action resumes the existing change');
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
 for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("input[type=checkbox]")');attempt++)await wait(100);
 await client.evaluate(`window.holdAction=true;document.querySelector('input[type=checkbox]').click();const button=[...document.querySelectorAll('button')].find(element=>element.textContent.includes('Accept equipment change'));button.click();button.click()`);await wait(50);
 assert.equal(await client.evaluate('window.calls.length'),1,'Rapid repeated decisions invoke one settlement action');
 await client.evaluate(`window.proposal={...window.proposal,id:'another-swap',serverNow:Date.now(),expiresAt:Date.now()+60000};window.mountSwap('another-swap')`);
 for(let attempt=0;attempt<80&&!await client.evaluate(`window.queryArgs.id==='another-swap'&&!!document.querySelector("input[type=checkbox]")`);attempt++)await wait(30);
 assert.equal(await client.evaluate('document.querySelector("input[type=checkbox]").checked'),false,'Consent does not carry into another proposal');
 await client.evaluate(`window.finishAction({applied:true})`);await wait(50);
 assert.equal(await client.evaluate('!!document.querySelector("[role=status]")'),false,'An old proposal result cannot report completion in the new proposal');
 await client.evaluate(`document.querySelector('input[type=checkbox]').click();window.mountSwap('another-swap','another-token')`);
 for(let attempt=0;attempt<80&&!await client.evaluate(`window.queryArgs.token==='another-token'&&!!document.querySelector("input[type=checkbox]")`);attempt++)await wait(30);
 assert.equal(await client.evaluate('document.querySelector("input[type=checkbox]").checked'),false,'Consent also resets when the signed-in account changes');
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:768,height:900,deviceScaleFactor:1,mobile:true});await wait(100);
 assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,'The equipment-change card has no horizontal overflow at tablet width');
 assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-swap-approval"]').getBoundingClientRect().right<=innerWidth`),true,'The card stays within the tablet viewport');
 fs.writeFileSync('/tmp/dbc-swap-card-tablet.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
 for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("input[type=checkbox]")');attempt++)await wait(100);
 await client.evaluate(`window.holdAction=true;document.querySelector('input[type=checkbox]').click();[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept equipment change')).click()`);await wait(50);
 await client.evaluate(`window.proposal={...window.proposal,status:'withdrawn'};window.mountSwap('fixture-swap')`);await wait(80);
 await client.evaluate(`window.finishAction({applied:true})`);await wait(80);
 const withdrawal=await client.evaluate(`({copy:document.querySelector('[data-testid="rental-swap-approval"]').innerText,notice:document.querySelector('[data-testid="rental-swap-approval"] [role="status"]')?.textContent})`);
 assert.match(withdrawal.copy,/withdrawn/i);
 assert.doesNotMatch(withdrawal.copy,/change is being processed/i,'A late settlement action result cannot contradict a same-proposal withdrawal');
 console.log('PASS renter equipment proposal: real listing photos, credit adjustment states, removal, expiry, consent, and decline; synthetic rental data only.');
 }finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
