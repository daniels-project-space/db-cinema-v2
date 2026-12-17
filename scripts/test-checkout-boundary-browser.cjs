/** Actual checkout boundary choices and persisted basket; never submits payment. */
const fs=require('node:fs'),assert=require('node:assert/strict');
process.env.DBC_CDP_URL??='http://localhost:9227';
const root=require('node:path').resolve(__dirname,'..'),art=process.env.DBC_CHECKOUT_SCREENSHOTS||'/tmp/dbc-boundary-times';
const src=fs.readFileSync(root+'/scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',src.slice(0,src.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const {ConvexHttpClient}=require(root+'/node_modules/convex/browser'),{api}=require(root+'/convex/_generated/api.js');
const {resolveConvexTestTarget}=require('./lib/convexTestTarget.cjs');
const backend=resolveConvexTestTarget(process.env),base=process.env.DBC_CHECKOUT_ROOT||'http://localhost:41935',client=new ConvexHttpClient(backend),delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const version=await(await fetch(process.env.DBC_CDP_URL+'/json/version')).json(),ws=new WebSocket(version.webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 let next=0;const pending=new Map();ws.addEventListener('message',e=>{const r=JSON.parse(e.data);if(r.id){const p=pending.get(r.id);pending.delete(r.id);if(p)clearTimeout(p.timer);r.error?p?.reject(Error(r.error.message)):p?.resolve(r.result)}});
 const browser=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;const timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser context command timed out: '+method))},30000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
 const context=await browser('Target.createBrowserContext');let c;
 try{
  const target=await browser('Target.createTarget',{url:'about:blank',browserContextId:context.browserContextId});c=await connect(null,target.targetId);await c.cmd('Page.enable');await c.cmd('Runtime.enable');c.on(m=>{if(m.method==='Runtime.exceptionThrown')console.error(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)});

  fs.mkdirSync(art,{recursive:true});
  const result=await client.query(api.catalog.listListings,{}),rows=(Array.isArray(result)?result:result.items??result.listings??[]).filter(x=>x.pricing&&!x.marketingOnly&&!x.displayOnly&&(x.heroImage||x.imageSources?.length));
  const future=new Date(Date.now()+90*86400000),date=Date.UTC(future.getUTCFullYear(),future.getUTCMonth(),future.getUTCDate()),dateString=new Date(date).toISOString().slice(0,10);
  let listing,slots;
  for(const candidate of rows){const s=await client.query(api.availability.forTimeSlots,{listingId:candidate._id,start:date,end:date,pickupTime:'18:00',returnTime:'20:00',items:[]});if(s.available>0&&s.available<=4&&s.validPairs?.some(p=>p.pickupTime==='21:00'&&p.returnTime==='22:00')&&s.pickupBoundarySlots?.includes('22:00')&&s.returnBoundarySlots?.includes('09:00')){listing=candidate;slots=s;break}}
  assert(listing,'Requires imaged real available gear with boundary times and a small physical pool for the shared-stock checkout proof');
  async function until(expr,label){
   for(let i=0;i<200;i++){
    try{if(await c.evaluate(expr))return;}
    catch(error){
     // Only read-only readiness checks may retry while navigation replaces a
     // document. Clicks, assertions and all other protocol errors still fail.
     if(!/Inspected target navigated|Execution context was destroyed|Cannot find context/.test(error.message))throw error;
    }
    await delay(200);
   }
   throw Error(label);
  }
  async function reload(){
   const before=await c.evaluate('performance.timeOrigin');await c.cmd('Page.reload');
   await until(`performance.timeOrigin!==${before}&&document.readyState==='complete'`,'New checkout document finishes loading');
  }
  await c.cmd('Page.navigate',{url:base+'/checkout'});await until(`document.querySelector('main')&&location.pathname==='/checkout'`,'Checkout loads');
  const item={key:listing._id+':boundary-proof',listingId:listing._id,slug:listing.slug,title:listing.title,heroImage:listing.heroImage??null,start:dateString,end:dateString,pickupTime:'18:00',returnTime:'20:00',days:1,perDay:listing.pricing.daily,total:listing.pricing.daily,deposit:listing.depositAmount};
  await c.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(!sessionStorage.getItem('boundary-proof-seeded')){localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([item]))});localStorage.removeItem('dbc_membership_selection_v1');sessionStorage.setItem('boundary-proof-seeded','1')}`});await reload();
  const savedBasket=await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))`);
  await c.cmd('Page.navigate',{url:base+'/gear/'+encodeURIComponent(listing.slug)});await until(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`,'Date-only listing booking loads');
  assert.equal(await c.evaluate(`!!document.querySelector('[data-checkout-item-times],input[type="time"],[data-testid="rental-handover-time"]')`),false,'Listing page does not ask for exact handover times before adding to the kit');
  const untimedBasket=savedBasket.map(({pickupTime,returnTime,...line})=>line);
  await c.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(untimedBasket))})`);await reload();
  await c.cmd('Page.navigate',{url:base+'/cart'});await until(`!!document.querySelector('[data-testid="cart-item-date-range"]')`,'Untimed basket loads');
  assert.equal(await c.evaluate(`!!document.querySelector('[data-checkout-item-times],input[type="time"],[data-testid="rental-handover-time"]')`),false,'Basket lets renters review dates without asking for exact times');
  await c.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(savedBasket))})`);await reload();
  await c.cmd('Page.navigate',{url:base+'/checkout'});await until(`document.querySelector('main')&&location.pathname==='/checkout'`,'Checkout loads after the untimed basket review');
  await until(`!!document.querySelector('[data-testid="checkout-progress-01"]')&&!document.querySelector('[data-testid="checkout-progress-01"]').disabled`,'Checkout Details navigation is available');
  const checkoutPolicy=await client.query(api.settings.get,{});
  if(checkoutPolicy?.checkoutProfilePhotoRequired===undefined){
   await c.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]')?.click()`);
   await until(`document.querySelector('[data-testid="checkout-step-heading-01"]')?.closest('section').hidden===false&&!!document.querySelector('#co-email')`,'Checkout Details are visible before proving the missing-policy gate');
   await c.evaluate(`(()=>{const values={'#co-email':'boundary-proof@example.com','#co-name':'Boundary Test Renter','#co-phone':'+447700900123','#co-billing-address':'10 Downing Street, London, SW1A 2AA','#co-billing-postcode':'SW1A 2AA'};for(const[selector,value]of Object.entries(values)){const element=document.querySelector(selector);if(!element)throw Error('Missing checkout details field '+selector);const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value')?.set;if(!setter)throw Error('Missing input value setter '+selector);setter.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}))}})()`);
   await delay(500);
   const blocked=await c.evaluate(`(()=>({step:document.querySelector('[data-testid="checkout-progress-01"]')?.closest('li')?.getAttribute('aria-current'),continueDisabled:document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled,photoVisible:!!document.querySelector('#co-checkout-photo'),paymentDisabled:document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===true}))()`);
   assert.equal(blocked.step,'step','Checkout stays on Details when the backend omits its required photo policy');
   assert.equal(blocked.continueDisabled,true,'Valid contact/address details cannot bypass the missing photo-policy contract');
   assert.equal(blocked.photoVisible,false,'Checkout does not invent a profile-photo requirement when the backend omits its policy');
   assert.equal(blocked.paymentDisabled,true,'Payment cannot be submitted while the photo-policy contract is unavailable');
   console.log(`PASS checkout fails closed with missing photo-policy contract (global checkout ${checkoutPolicy.checkoutEnabled?'enabled':'disabled'}); no booking or payment was attempted.`);
   return;
  }
  await c.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-progress-01"]')?.closest('li')?.getAttribute('aria-current')==='step'&&!!document.querySelector('#co-email')&&!!document.querySelector('#co-checkout-photo')`,'Guest contact and required photo fields load in the active Details step');
  await c.evaluate(`(()=>{const values={'#co-email':'boundary-proof@example.com','#co-name':'Boundary Test Renter','#co-phone':'+447700900123','#co-billing-address':'10 Downing Street, London, SW1A 2AA','#co-billing-postcode':'SW1A 2AA'};for(const[selector,value]of Object.entries(values)){const element=document.querySelector(selector);if(!element)throw Error('Missing checkout details field '+selector);const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value')?.set;if(!setter)throw Error('Missing input value setter '+selector);setter.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}))}})()`);
  const photoPath=art+'/checkout-boundary-profile.png';fs.writeFileSync(photoPath,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=','base64'));
  await c.cmd('DOM.enable');const documentNode=await c.cmd('DOM.getDocument'),photoInput=await c.cmd('DOM.querySelector',{nodeId:documentNode.root.nodeId,selector:'#co-checkout-photo'});
  assert(photoInput.nodeId,'Guest checkout requires the profile-photo field before fulfilment');
  await c.cmd('DOM.setFileInputFiles',{nodeId:photoInput.nodeId,files:[photoPath]});
  await until(`!!document.querySelector('[data-testid="checkout-progress-02"]')&&!document.querySelector('[data-testid="checkout-progress-02"]').disabled`,'Required checkout details are entered before fulfilment');
  await c.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
  await until(`!!document.querySelector('[data-testid="fulfilment-pickup"]')`,'Fulfilment opens after completing checkout details');
  const fulfilment=await c.evaluate(`(()=>{const pickup=document.querySelector('[data-testid="fulfilment-pickup"]'),delivery=document.querySelector('[data-testid="fulfilment-delivery"]');return{pickup:pickup?{label:pickup.getAttribute('aria-label'),pressed:pickup.getAttribute('aria-pressed'),text:pickup.innerText}:null,delivery:delivery?{label:delivery.getAttribute('aria-label'),pressed:delivery.getAttribute('aria-pressed'),text:delivery.innerText}:null}})()`);
  assert(fulfilment.pickup&&fulfilment.pickup.label==='Pick up in Trafalgar Square'&&fulfilment.pickup.text.toLowerCase().includes('in trafalgar square')&&fulfilment.pickup.pressed==='true','Checkout clearly identifies Trafalgar Square pickup as the selected option');
  assert(fulfilment.delivery&&fulfilment.delivery.label==='Delivery, quoted by distance'&&fulfilment.delivery.text.includes('Delivery'),'Checkout retains a distinct delivery option');
  await c.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);assert.equal(await c.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').getAttribute('aria-pressed')`),'true','Delivery remains selectable');
  await c.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);assert.equal(await c.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true','Pickup remains independently selectable');
  const picker=n=>`document.querySelectorAll('[data-checkout-item-times] [role=combobox]')[${n}]`;
  async function ready(){
   await until(`!!document.querySelector('[data-checkout-item-times] > button[aria-controls]')`,'Item time row loads');
   // The row may open itself after hydration. Re-check its current state before
   // opening it, since a single early click can race the initial expansion.
   for(let attempt=0;attempt<200;attempt++){
    const state=await c.evaluate(`(()=>{const row=document.querySelector('[data-checkout-item-times] > button[aria-controls]');const picker=${picker(0)};if(picker&&!picker.disabled)return 'ready';if(row?.getAttribute('aria-expanded')==='false'){row.click();return 'opened'}return 'waiting'})()`);
    if(state==='ready')return;
    await delay(200);
   }
   throw Error('Item time controls did not become ready after opening the row');
  }
  async function select(n,time){await ready();await c.evaluate(`${picker(n)}.click()`);await until(`!!document.querySelector('[role=listbox]')`,'Time choices open');assert.equal(await c.evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent===${JSON.stringify(time)})?.getAttribute('aria-disabled')`),'false',`${time} is stock-free independently of clock ordering`);await c.evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent===${JSON.stringify(time)}).click()`)}
  await ready();console.log('Boundary checkout loaded');
  await select(0,'21:00');await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime==='21:00'&&JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime==='22:00'`,'Return auto-adjusts after changed pickup');assert(await c.evaluate(`document.body.innerText.includes('Return moved to 22:00')`),'Adjustment is visibly announced');
  await ready();await c.evaluate(`${picker(1)}.click()`);await until(`!!document.querySelector('[role=listbox]')`,'Same-day return choices open');assert.equal(await c.evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent==='09:00')?.getAttribute('aria-disabled')`),'true','A return at or before pickup is disabled on the same day');await c.evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent==='09:00').click()`);await delay(200);assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime`),'21:00');assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime`),'22:00','An invalid return click keeps the last valid pair');assert.equal(await c.evaluate(`document.querySelector('main').innerText.includes('Some gear is unavailable')`),false,'Clock ordering is not reported as unavailable stock');await c.evaluate(`${picker(1)}.click()`);
  await reload();await ready();assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime`),'21:00');assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime`),'22:00','The valid pair survives checkout reload');
  await select(0,'22:00');await until(`(()=>{const line=JSON.parse(localStorage.getItem('dbc_cart_v1'))[0];return line.pickupTime==='22:00'&&!line.returnTime&&document.querySelector('[data-checkout-item-times]').innerText.toLowerCase().includes('change the return date')})()`,'Last pickup clears the incompatible return and asks for a later return date');assert.equal(await c.evaluate(`document.querySelector('main').innerText.includes('Some gear is unavailable')`),false,'A missing later return is not reported as unavailable stock');
  await select(0,'18:00');await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime==='18:00'`,'Earlier pickup is selected without restoring an invalid return');if(await c.evaluate(`!JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime`))await select(1,'19:00');await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime==='19:00'`,'A later same-day return completes the valid pair');
  await reload();await ready();assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime`),'18:00');assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime`),'19:00');
  await c.evaluate(`(()=>{const lines=JSON.parse(localStorage.getItem('dbc_cart_v1'));lines[0].returnTime='09:00';localStorage.setItem('dbc_cart_v1',JSON.stringify(lines))})()`);await reload();await until(`(()=>{const line=JSON.parse(localStorage.getItem('dbc_cart_v1'))[0];return line.pickupTime==='18:00'&&!line.returnTime})()`,'A legacy invalid same-day return is cleared on load');await ready();assert.equal(await c.evaluate(`document.querySelector('[data-checkout-item-times]').innerText.includes('Return must be later than pickup')`),false,'Legacy invalid times do not remain selected');
  const screenshots=[];
  for(const width of [1440,390]){await c.cmd('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600});const choices=await c.evaluate(`(()=>{const pickup=document.querySelector('[data-testid="fulfilment-pickup"]'),delivery=document.querySelector('[data-testid="fulfilment-delivery"]');if(!pickup||!delivery)return null;const a=pickup.getBoundingClientRect(),b=delivery.getBoundingClientRect();return{pickup:{label:pickup.getAttribute('aria-label'),left:a.left,right:a.right,top:a.top,bottom:a.bottom},delivery:{label:delivery.getAttribute('aria-label'),left:b.left,right:b.right,top:b.top,bottom:b.bottom}}})()`);assert(choices&&choices.pickup.label==='Pick up in Trafalgar Square'&&choices.delivery.label==='Delivery, quoted by distance','Pickup and delivery wording remains accessible on desktop and mobile');assert(!(Math.min(choices.pickup.right,choices.delivery.right)>Math.max(choices.pickup.left,choices.delivery.left)&&Math.min(choices.pickup.bottom,choices.delivery.bottom)>Math.max(choices.pickup.top,choices.delivery.top)),'Fulfilment choices do not overlap at desktop or mobile widths');await c.evaluate(`document.querySelector('[data-checkout-item-times]').scrollIntoView({block:'center',behavior:'instant'})`);await delay(200);await c.evaluate(`${picker(0)}.click()`);await until(`!!document.querySelector('[role=listbox]')`,'Choices open');assert.equal(await c.evaluate(`document.documentElement.scrollWidth>innerWidth`),false);const shot=await c.cmd('Page.captureScreenshot',{format:'png'}),path=art+'/boundary-times-'+width+'.png';fs.writeFileSync(path,Buffer.from(shot.data,'base64'));screenshots.push(path);await c.evaluate(`${picker(0)}.click()`)}

  console.log('Same-day choices and persisted-pair repair passed');
  // The same clock order is valid across different dates: test the real backend
  // and persisted customer controls with a full three-day rental.
  const end=date+2*86400000,endString=new Date(end).toISOString().slice(0,10);
  const periodSlots=await client.query(api.availability.forTimeSlots,{listingId:listing._id,start:date,end,pickupTime:'21:00',returnTime:'09:00',items:[]});
  assert.equal(periodSlots.available>=1,true,'Real catalogue equipment is free for the full selected multi-day period');
  const periodItem={...item,end:endString,pickupTime:'21:00',returnTime:'09:00',days:3,total:3*item.perDay};
  await c.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(!sessionStorage.getItem('period-proof-seeded')){localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([periodItem]))});sessionStorage.setItem('period-proof-seeded','1')}`});
  await reload();await ready();
  console.log('Multi-day checkout loaded');
  assert.equal(await c.evaluate(`document.querySelector('[data-checkout-item-times]').innerText.includes('Return must be later than pickup')`),false,'Evening pickup followed by morning return on a later date has no ordering error');
  for(const [n,allowed]of [[0,periodSlots.pickupBoundarySlots],[1,periodSlots.returnBoundarySlots]]){
   await c.evaluate(`${picker(n)}.click()`);await until(`!!document.querySelector('[role=listbox]')`,'Multi-day choices open');
   const actual=await c.evaluate(`[...document.querySelectorAll('[role=option]')].filter(e=>e.getAttribute('aria-disabled')==='false').map(e=>e.textContent)`);
   assert.deepEqual(actual,allowed,'Customer menu matches actual full-period stock');await c.evaluate(`${picker(n)}.click()`);
  }
  const persisted=await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0]`);assert.equal(persisted.pickupTime,'21:00');assert.equal(persisted.returnTime,'09:00');assert.equal(persisted.end,endString);
  const full=await client.query(api.availability.forCart,{items:[{listingId:listing._id,start:date,end,pickupTime:'21:00',returnTime:'09:00'}]});assert.equal(full[listing._id].ok,true,'Complete period passes the authoritative basket check');
  const untimed={...periodItem};delete untimed.pickupTime;delete untimed.returnTime;
  const untimedPair=periodSlots.validPairs.find(pair=>pair.pickupTime!==pair.returnTime);
  assert.ok(untimedPair,'The available full-period item has a complete pickup and return pair');
  await c.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(!sessionStorage.getItem('untimed-proof-seeded')){localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([untimed]))});sessionStorage.setItem('untimed-proof-seeded','1')}`});
  await reload();
  await until(`document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText.toLowerCase().includes('temporarily paused')||(${picker(0)}&&!${picker(0)}.disabled)`,'Checkout either enables its item-time controls or shows the global pause');
  const checkoutPaused=await c.evaluate(`document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText.toLowerCase().includes('temporarily paused')===true`);
  if(checkoutPaused){
    assert(await c.evaluate(`document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText.includes('temporarily paused')`),'The staged global checkout pause is clearly disclosed');
    assert(await c.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled&&document.querySelector('[data-testid="checkout-pay-button"]')?.innerText.includes('Checkout temporarily paused')`),'Payment remains disabled while checkout is globally paused');
    console.log('Global checkout pause confirmed; multi-day time UI remains blocked and is not reported as checkout-ready');
  }else{
    await ready();
    assert(await c.evaluate(`document.querySelector('[data-checkout-item-times]')?.innerText.includes('Times needed')`),'Untimed checkout shows the per-item missing-times status without a separate blocking banner');
    await select(0,untimedPair.pickupTime);await select(1,untimedPair.returnTime);
    await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime===${JSON.stringify(untimedPair.pickupTime)}&&JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime===${JSON.stringify(untimedPair.returnTime)}`,'Missing clocks can be completed in checkout');
  }
  assert.equal(await c.evaluate(`document.querySelector('main').innerText.includes('Some gear is unavailable')`),false,'Incomplete selection is not a stock verdict');
  const competingItems=Array.from({length:slots.available+1},(_,index)=>({...item,key:`${listing._id}:next-window-${index}`}));
  const competingRequests=competingItems.map(line=>({listingId:line.listingId,start:date,end:date,pickupTime:'18:00',returnTime:'20:00'}));
  const blocked=await client.query(api.availability.forCart,{items:competingRequests});assert.equal(blocked[listing._id].ok,false,'Duplicate basket lines exceed the real available pool');
  const next=await client.query(api.availability.nextAvailableForCart,{items:competingRequests,lineIndices:competingRequests.map((_,index)=>index)});
  assert.equal(next.length,competingItems.length,'Every identical unavailable line is included in the grouped availability check');
  assert(next.every(entry=>!entry.currentlyAvailable&&entry.suggestion),'A real next pickup time is available for each separately movable copy');
  assert(next.every(entry=>entry.suggestion.start===next[0].suggestion.start&&entry.suggestion.end===next[0].suggestion.end&&entry.suggestion.pickupTime===next[0].suggestion.pickupTime&&entry.suggestion.returnTime===next[0].suggestion.returnTime),'Identical copies share the same next rental window');
  const shiftedRequests=competingRequests.map((line,index)=>index===0?{...line,start:next[0].suggestion.start,end:next[0].suggestion.end,pickupTime:next[0].suggestion.pickupTime,returnTime:next[0].suggestion.returnTime}:line);
  assert.equal((await client.query(api.availability.forCart,{items:shiftedRequests}))[listing._id].ok,true,'Moving one copy preserves the full basket stock check');
  let nextScreenshot=null,duplicateLinesGrouped=false,thumbnailVisible=false,nextAvailabilityDateAndHourVisible=false,oneClickShiftMovesOneCopy=false,shiftedBasketPassesStockCheck=false;
  if(checkoutPaused){
   console.log('Global checkout pause blocks customer-side availability recovery UI; authoritative stock and next-window queries passed above');
  }else{
   await c.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(competingItems))})`);await reload();
   await until(`document.body.innerText.includes('Next available pickup:')&&document.body.innerText.includes(${JSON.stringify(`${competingItems.length} identical rentals in your basket`)})&&document.body.innerText.includes(${JSON.stringify(`Shift one of ${competingItems.length} rentals to this time`)})&&!!document.querySelector('[data-testid="next-availability-thumbnail"] img')`,'Unavailable duplicate rentals show once with an image and one-copy shift');
   assert.equal(await c.evaluate(`document.querySelectorAll('[data-testid="next-availability-group"]').length`),1,'Identical unavailable lines render as one group instead of duplicate cards');duplicateLinesGrouped=true;
   const visibleSuggestion=await c.evaluate(`document.querySelector('[aria-label="Next available rental times"]')?.innerText`);
   assert(visibleSuggestion.includes(new Date(next[0].suggestion.start).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'})),'Checkout displays the backend-verified pickup date');nextAvailabilityDateAndHourVisible=true;
   await c.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await c.evaluate(`document.querySelector('[aria-label="Next available rental times"]').scrollIntoView({block:'center',behavior:'instant'})`);await delay(200);
   nextScreenshot=art+'/next-availability-390.png';const nextShot=await c.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(nextScreenshot,Buffer.from(nextShot.data,'base64'));thumbnailVisible=true;
   await c.evaluate(`document.querySelector('[aria-label="Next available rental times"] button')?.click()`);
   await until(`(()=>{const lines=JSON.parse(localStorage.getItem('dbc_cart_v1'));return lines[0].start===${JSON.stringify(new Date(next[0].suggestion.start).toISOString().slice(0,10))}&&lines[0].end===${JSON.stringify(new Date(next[0].suggestion.end).toISOString().slice(0,10))}&&lines[0].pickupTime===${JSON.stringify(next[0].suggestion.pickupTime)}&&lines[0].returnTime===${JSON.stringify(next[0].suggestion.returnTime)}})()`,'One click shifts one selected copy to the verified date and times');
   const afterShift=await c.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))`);assert.equal(afterShift.length,competingItems.length,'One-copy shift preserves the basket quantity');assert.equal(afterShift[1].start,item.start,'Other rental dates remain unchanged');assert.equal(afterShift[1].pickupTime,item.pickupTime,'Other rental times remain unchanged');oneClickShiftMovesOneCopy=true;
   assert.equal(await client.query(api.availability.forCart,{items:afterShift.map(line=>({listingId:line.listingId,start:Date.parse(line.start+'T00:00:00Z'),end:Date.parse(line.end+'T00:00:00Z'),pickupTime:line.pickupTime,returnTime:line.returnTime}))}).then(result=>result[listing._id].ok),true,'Browser-applied shift remains valid in the authoritative cart query');shiftedBasketPassesStockCheck=true;
  }
  const receipt={result:'PASS',checkedAt:new Date().toISOString(),base,backend,listingId:listing._id,date:dateString,independentBoundarySlots:true,multiDayFullPeriodVerified:true,multiDayTimeControlsVerified:!checkoutPaused,checkoutPaused,automaticReturnAdjustmentVisible:true,sameDayInvalidReturnRejected:true,lastPickupClearsReturn:true,legacyInvalidPairRepaired:true,persistedAfterReload:true,nextAvailabilityDateAndHourVisible,duplicateLinesGrouped,thumbnailVisible,oneClickShiftMovesOneCopy,shiftedBasketPassesStockCheck,nextAvailabilityScreenshot:nextScreenshot,paymentSubmitted:false,accountOrCustomerCreated:false,screenshots};fs.writeFileSync(art+'/boundary-times-receipt.json',JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
 }catch(error){console.error(error);throw error;}finally{c?.close();try{await browser('Target.disposeBrowserContext',{browserContextId:context.browserContextId});}finally{ws.close()}}
})().catch(e=>{console.error(e);process.exitCode=1});
