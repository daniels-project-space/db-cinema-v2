/** Real Next checkout navigation/React/price refresh; read-only catalogue and quotes. Never submits payment. */
const fs=require('node:fs'),assert=require('node:assert/strict');
const root=require('node:path').resolve(__dirname,'..');
const src=fs.readFileSync(root+'/scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',src.slice(0,src.indexOf('const { ConvexHttpClient }'))+'\nreturn connect;')(require);
const {ConvexHttpClient}=require('convex/browser'),{api}=require('../convex/_generated/api.js');
const {resolveConvexTestTarget}=require('./lib/convexTestTarget.cjs');
const {RENTAL_DRAFT_RELEASE_READY}=require('./lib/rentalTestHarness.cjs').load('shared/rentalAgreementRelease.ts');
const base=process.env.DBC_CHECKOUT_ROOT||process.env.DBC_BROWSER_ROOT||'http://localhost:41848';
const cv=new ConvexHttpClient(resolveConvexTestTarget(process.env));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const r=await cv.query(api.catalog.listListings,{}),rows=(Array.isArray(r)?r:r.items??r.listings??[]).filter(x=>x.pricing&&!x.marketingOnly&&!x.displayOnly);
 const future=new Date(Date.now()+90*86400000),start=Date.UTC(future.getUTCFullYear(),future.getUTCMonth(),future.getUTCDate()),end=start+2*86400000;
 let listing;for(const l of rows){const a=await cv.query(api.availability.forCart,{items:[{listingId:l._id,start,end}]});if(a[l._id]?.ok){listing=l;break}}assert(listing,'Read-only test requires one actually available listing');
 const cart=[{key:listing._id+':draft-test',listingId:listing._id,slug:listing.slug,title:listing.title,heroImage:listing.heroImage,
  start:new Date(start).toISOString().slice(0,10),end:new Date(end).toISOString().slice(0,10),days:3,perDay:listing.pricing.daily,total:listing.pricing.daily*3,deposit:listing.depositAmount}];
 const c=await connect();let failure;
 const output=process.env.DBC_CHECKOUT_SCREENSHOTS||'/root/dbc-checkout-draft-review';fs.mkdirSync(output,{recursive:true});
 async function until(expression,label){for(let n=0;n<160;n++){if(await c.evaluate(expression))return;await delay(200)}throw Error(label)}
 async function fill(id,value){await c.evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});if(!e)throw Error('Missing field');const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await delay(50)}
 async function selectDeliveryPostcode(query,postcode){await fill('co-delivery-postcode',query);await until(`[...document.querySelectorAll('[role="option"] button')].some(e=>e.innerText===${JSON.stringify(postcode)})`,'Postcode suggestions render');await c.evaluate(`[...document.querySelectorAll('[role="option"] button')].find(e=>e.innerText===${JSON.stringify(postcode)}).click()`);await until(`document.getElementById('co-delivery-postcode')?.value===${JSON.stringify(postcode)}`,'Suggested delivery postcode is selected');}
 async function ready(){await until(`!!document.getElementById('co-sig')&&!document.getElementById('co-sig').disabled`,'Fresh quote must enable signature');await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent==='true'`,'The displayed security state must belong to the current quote');await delay(350);await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent==='true'`,'The current quote must remain settled before consent');}
 async function assertSecurityQuoteState(){
  const state=await c.evaluate(`(()=>{
    const calculation=document.querySelector('[data-testid="checkout-calculation"]');
    const agreement=document.querySelector('[data-testid="rental-consent"] a[data-agreement-group="equipment"]');
    return {
      quoteCurrent:calculation?.dataset.quoteCurrent==='true',
      securityRow:!!calculation?.querySelector('[data-testid="refundable-security"]'),
      consent:document.querySelector('[data-testid="saved-card-consent-text"]')?.textContent??'',
      equipmentAgreement:agreement?.href??null,
    };
  })()`);
  assert.equal(state.quoteCurrent,true,'Security terms must belong to the current quote');
  assert.equal(state.securityRow,false,'Saved-card consent stays out of the charge breakdown');
  assert.match(state.consent,/^I agree to all terms and conditions above\. I have read them\.(?: I also agree to use my uploaded photo on my profile and in chat after email verification\.)?$/);
  assert(state.equipmentAgreement,'The renter can inspect detailed saved-card terms through the linked agreement');
  const agreement = new URL(state.equipmentAgreement);
  assert.equal(agreement.origin,new URL(base).origin);
  assert.equal(agreement.pathname,'/legal/checkout');
  assert.equal(agreement.searchParams.get('group'),'equipment');
  assert.match(agreement.searchParams.get('documents')??'',/(?:^|,)deposit-agreement@[\w.-]+(?:,|$)/);
  const terms = await c.evaluate(`new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.title = 'Checkout agreement';
    frame.style.cssText = 'position:fixed;width:8px;height:8px;opacity:0;pointer-events:none';
    let ticks = 0;
    const finish = text => { frame.remove(); resolve({ ok: true, text }); };
    frame.onload = () => {
      const read = () => {
        let text = '';
        try { text = frame.contentDocument?.body?.innerText ?? ''; } catch { text = ''; }
        if (/saved card|saved-card/i.test(text) || /not available|is not available/i.test(text) || ++ticks > 100) finish(text);
        else setTimeout(read, 50);
      };
      read();
    };
    frame.src = ${JSON.stringify(agreement.href)};
    document.body.appendChild(frame);
  })`);
  assert(terms.ok&&/saved card|saved-card/i.test(terms.text),'The versioned bundle route serves the saved-card terms');
 }
 async function assertPendingSecurityQuoteState(){
  const state=await c.evaluate(`(()=>{const e=document.querySelector('[data-testid="checkout-calculation"]');return {quoteCurrent:e?.dataset.quoteCurrent==='true',text:e?.textContent??'',status:e?.querySelector('[role="status"][data-testid="checkout-security-quote-status"]')?.textContent??'',payDisabled:document.querySelector('[data-testid="checkout-pay-button"]')?.disabled,consentDisabled:document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled}})()`);
  assert.equal(state.quoteCurrent,false,'A changed rental time must invalidate the previous quote immediately');
  assert.equal(state.status,'Updating price…','The price update is announced through a concise live region');
  assert.doesNotMatch(state.text,/quote updating|payment remains disabled|previous (?:refundable deposit|card authorisation)/i);
  assert.equal(state.payDisabled,true,'An unresolved quote keeps payment disabled');
  assert.equal(state.consentDisabled,true,'An unresolved quote cannot be accepted');
 }
 async function openStep(step){
  const progress = JSON.stringify('[data-testid="checkout-progress-' + step + '"]');
  await until(`document.querySelector(${progress})?.disabled===false`,'Previous checkout stage has all required details');
  await c.evaluate(`document.querySelector(${progress}).click()`);
  await until(`document.querySelector(${progress}).closest('li').getAttribute('aria-current')==='step'`,'Checkout opens the intended stage');
 }
 async function selectProfilePhotoIfRequired(){
  await c.evaluate(`(async () => {
    const input = document.getElementById('co-checkout-photo');
    if (!input || input.files.length) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const frame = canvas.getContext('2d');
    frame.fillStyle = '#4d6170';
    frame.fillRect(0, 0, canvas.width, canvas.height);
    const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer();
    files.items.add(new File([photo], 'synthetic-profile.png', { type:'image/png' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
 }
 async function ensureTimePickers(){
  await selectProfilePhotoIfRequired();
  await openStep('02');
  await c.evaluate(`document.querySelectorAll('[data-checkout-item-times]>button[aria-expanded="false"]').forEach(e=>e.click())`);
  await until(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]').length>=2`,'Rental time controls render');
 }
 async function timePickerId(index){return c.evaluate(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]')[${index}]?.id??null`);}
 async function openTimePicker(index){
  await until(`(()=>{
    const picker=document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]')[${index}];
    if(picker&&!picker.disabled){picker.click();return true;}
    const row=document.querySelector('[data-checkout-item-times]>button[aria-expanded="false"]');
    if(row)row.click();
    return false;
  })()`,'Time availability settles and the current picker opens');
  await until(`!!document.querySelector('[role=listbox]')`,'Custom time options must open');
 }
 async function chooseTime(index,time){
  await openTimePicker(index);
  await c.evaluate(`([...document.querySelectorAll('[role=option]')].find(e=>e.innerText===${JSON.stringify(time)})??(()=>{throw Error('Missing time option')})()).click()`);
  const field=index===0?'pickupTime':'returnTime';
  await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))?.some(item=>item.${field}===${JSON.stringify(time)})`,'Selected rental time saves to the basket');
  await assertPendingSecurityQuoteState();
  await until(`![...document.querySelectorAll('[data-checkout-item-times]')].some(e=>e.innerText.includes('Updating rental duration and price…'))`,'Rental time price update settles');
  await ready();
 }
 async function navigate(path){const epoch=await c.evaluate('performance.timeOrigin');await c.cmd('Page.navigate',{url:base+path});await until(`performance.timeOrigin!==${epoch}&&document.readyState==='complete'`,'New checkout document');if(RENTAL_DRAFT_RELEASE_READY)await ready();}
 try{
  await c.cmd('Page.enable');await c.cmd('Network.enable');await c.cmd('Network.setBlockedURLs',{urls:['*.mp4*','*.webm*','*.mov*']});
  await c.cmd('Page.navigate',{url:base+'/gear'});
  await until(`(document.body?.innerText.length??0)>100`,'Application must render');
  await c.evaluate(`sessionStorage.clear()`);
  await c.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(new URL(base).origin)}&&location.pathname==='/checkout'&&!sessionStorage.getItem('draft-browser-seeded')){localStorage.removeItem('dbc_acct');localStorage.removeItem('dbc_membership_selection_v1');localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(cart))});sessionStorage.setItem('draft-browser-seeded','1')}`});
  await c.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin===${JSON.stringify(new URL(base).origin)}&&location.pathname==='/checkout'&&!window.__postcodeFetchMocked){window.__postcodeFetchMocked=true;const originalFetch=window.fetch.bind(window);window.fetch=(input,init)=>String(input).startsWith('https://api.postcodes.io/postcodes?')?Promise.resolve(new Response(JSON.stringify({result:[{postcode:'SW1A 1AA'},{postcode:'W1A 1AA'}]}),{status:200,headers:{'content-type':'application/json'}})):originalFetch(input,init)}`});
  await navigate('/checkout');
  if(!RENTAL_DRAFT_RELEASE_READY){
   await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent==='true'`,'Closed gate is checked against the current quote');
   assert.equal(await c.evaluate(`document.getElementById('co-sig')?.disabled`),true,'Closed rental release gate disables signing');
   assert.equal(await c.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled`),true,'Closed rental release gate disables consent');
   assert.equal(await c.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled`),true,'Closed rental release gate disables payment');
   console.log('PASS real checkout fails closed with current quote; ready-state browser coverage runs in test-checkout-ready-consent-browser.cjs. No payment submitted.');return;
  }
  await fill('co-email','draft-review@example.invalid');await fill('co-name','Draft Review Renter');await fill('co-phone','07000000000');await fill('co-billing-address','123 Fixture Street, London SW1A 1AA');await fill('co-billing-postcode','SW1A 1AA');await ready();
  await ensureTimePickers();
  for(const [index,time] of [[0,'10:00'],[1,'18:00']]){
   await openTimePicker(index);
   await c.evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.innerText===${JSON.stringify(time)}).click()`);
  }
  await ready();
  await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Details postcode prices both optional delivery choices before delivery is selected');
  assert.equal(await c.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','Showing delivery estimates keeps pickup selected');
  await c.evaluate(`document.querySelector('[data-testid=fulfilment-delivery]').click()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-postcode-source"]')?.textContent.includes('SW1A 1AA')`,'Delivery uses the postcode from Details');
  await c.evaluate(`[...document.querySelectorAll('[data-testid="checkout-delivery-postcode-source"] button')].find(button=>button.textContent.trim()==='Change postcode').click()`);
  await selectDeliveryPostcode('SW','SW1A 1AA');
  assert.equal(await c.evaluate(`document.getElementById('co-billing-postcode').value`),'SW1A 1AA','Delivery postcode selection does not replace billing postcode');
  await fill('co-delivery-address','12 Fixture Road, London W1A 1AA');
  await until(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid')==='true'`,'A delivery address with a different postcode fails validation');
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=checkout-step-continue-02]').disabled`),true,'Mismatched delivery address blocks fulfilment');
  await fill('co-delivery-address','12 Fixture Road, London SW1A 1AA');
  await until(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid')==='false'&&document.querySelector('[data-testid=checkout-delivery-quote]')?.dataset.postcode==='SW1A1AA'&&!document.querySelector('[data-testid=checkout-delivery-terms]')?.disabled`,'A matching delivery address receives a current postcode quote');
  await c.evaluate(`document.querySelector('[data-testid=checkout-delivery-terms]').click()`);
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=checkout-delivery-terms]').checked`),true,'Current delivery terms can be accepted');
  await selectDeliveryPostcode('W1','W1A 1AA');
  await until(`document.querySelector('[data-testid=checkout-delivery-quote]')?.dataset.postcode!=='SW1A1AA'&&document.querySelector('[data-testid=checkout-delivery-terms]')?.disabled===true&&!document.querySelector('[data-testid=checkout-delivery-terms]')?.checked`,'Changing delivery postcode expires the previous quote and terms');
  await fill('co-delivery-address','12 Fixture Road, London W1A 1AA');
  await until(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid')==='false'&&document.querySelector('[data-testid=checkout-delivery-quote]')?.dataset.postcode==='W1A1AA'&&!document.querySelector('[data-testid=checkout-delivery-terms]')?.disabled`,'Changed postcode receives a fresh quote after the address matches');
  assert.match(await c.evaluate(`document.querySelector('[data-testid=checkout-delivery-postcode-help]').innerText`),/W1A 1AA/,'The selected delivery postcode is shown separately for pricing');
  assert.equal(await c.evaluate(`document.getElementById('co-billing-postcode').value`),'SW1A 1AA','Delivery postcode changes preserve the billing postcode');
  await c.evaluate(`document.querySelector('[data-testid=fulfilment-pickup]').click()`);await ready();
  await openStep('03');await until(`document.querySelector('[data-testid=rental-agreement-checkbox]')?.disabled===false`,'Current quote consent context');await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').click()`);await fill('co-sig','Draft Review Renter');await delay(400);
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),true,'Typing signature must not uncheck terms');
  assert.equal(await c.evaluate(`document.getElementById('co-sig').value`),'Draft Review Renter');
  await fill('co-phone','07111111111');await delay(300);
  assert.equal(await c.evaluate(`document.getElementById('co-sig').value`),'','Changing signed details requires fresh signature');
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),true);
  const protectionLink = await c.evaluate(`(() => {
    const link=document.querySelector('[data-testid=checkout-free-cancellation] a');
    return {href:link.getAttribute('href'),target:link.target};
  })()`);
  assert.match(protectionLink.href,/^\/legal\/cancellation\?version=/);
  assert.equal(protectionLink.target,'_blank','Cancellation terms open without leaving the signed checkout');
  await ready();
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),true);
  await fill('co-sig','Draft Review Renter');
  const extendedEnd=new Date(end+86400000).toISOString().slice(0,10);
  await c.cmd('Page.navigate',{url:base+'/cart'});await until(`(document.body?.innerText??'').includes(${JSON.stringify(listing.title)})`,'Actual basket must render');
  assert.equal(await c.evaluate(`document.querySelectorAll('[data-checkout-item-times]').length`),0,'The basket must not ask for exact pickup or return times');
  assert.equal(await c.evaluate(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]').length`),0,'Time-slot controls appear only after entering checkout');
  await until(`!!document.querySelector('[data-cart-dates] button:not([disabled])')`,'Waiting for the basket quote capability to enable date changes');
  await c.evaluate(`document.querySelector('[data-cart-dates] button').click()`);
  await until(`!!document.querySelector('input[type="date"][aria-label^="Return date for"]')`,'Cart date editor opens');
  await c.evaluate(`(()=>{const e=document.querySelector('input[type="date"][aria-label^="Return date for"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(extendedEnd)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('[data-cart-date-save]')&&!document.querySelector('[data-cart-date-save]').disabled`,'Updated cart dates are available');
  await c.evaluate(`document.querySelector('[data-cart-date-save]').click()`);
  await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))?.[0]?.end===${JSON.stringify(extendedEnd)}&&!JSON.parse(localStorage.getItem('dbc_cart_v1'))?.[0]?.pickupTime&&!JSON.parse(localStorage.getItem('dbc_cart_v1'))?.[0]?.returnTime`,'Changing dates clears the now-unverified time selections');
  await navigate('/checkout');await ensureTimePickers();
  assert.deepEqual(await c.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-sig'].map(id=>document.getElementById(id).value)`),['draft-review@example.invalid','Draft Review Renter','07111111111','123 Fixture Street, London SW1A 1AA','']);
  assert.equal(await c.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','The saved pickup choice is restored');
  await c.evaluate(`document.querySelector('[data-testid=fulfilment-delivery]').click()`);
  await until(`!!document.getElementById('co-delivery-postcode')`,'The restored override opens the delivery postcode editor');
  assert.equal(await c.evaluate(`document.getElementById('co-delivery-postcode').value`),'W1A 1AA','A split delivery postcode draft restores independently');
  assert.equal(await c.evaluate(`document.getElementById('co-billing-postcode').value`),'SW1A 1AA','The billing postcode draft remains independent on restore');
  await c.evaluate(`document.querySelector('[data-testid=fulfilment-pickup]').click()`);
  const dates=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'});
  const expectedRange=dates.formatRange(...[cart[0].start,extendedEnd].map(day=>new Date(day+'T12:00:00Z')));
  const updatedSummary=await c.evaluate(`document.querySelector('[data-testid=checkout-summary-item]')?.innerText??''`);
  // Node and Chromium can use different spacing around the ICU range dash.
  const normalizeRange = value => value.replace(/\s+/g, '');
  assert(normalizeRange(updatedSummary).includes(normalizeRange(expectedRange)), 'Checkout summary reflects the changed basket rental dates');
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),false,'Consent for the previous quote is not reused after a basket change');
  assert.equal(await c.evaluate(`document.querySelector('[data-checkout-item-times]').innerText.includes('Times needed')`),true,'Changing rental dates requires fresh pickup and return times');
  await chooseTime(0,'10:00');await chooseTime(1,'18:00');
  await until(`document.querySelector('[data-checkout-item-times] > button')?.textContent.includes('10:00 → 18:00')`,'The saved pickup and return appear in the collapsed rental row');
  await until(`document.querySelector('[data-testid=rental-agreement-checkbox]')?.disabled===false`,'Updated quote consent context');
  assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),false,'Changing pickup or return times requires fresh quote consent');
  await openStep('03');
  await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').click()`);
  await fill('co-sig','Draft Review Renter');
  assert.equal(await c.evaluate(`!!document.querySelector('.toast-in')`),false,'Checkout time changes do not cover agreement controls with a cart toast');
  await assertSecurityQuoteState();
  assert.equal(await c.evaluate(`!!document.querySelector('[data-testid=checkout-free-cancellation] a')`),true,'Cancellation protection details remain available after basket changes');
  await until(`(()=>{try{return JSON.parse(sessionStorage.getItem('dbc_checkout_draft_v1:guest')||'{}').fields?.securityConsentContext?.startsWith('checkout-consent-v2:')===true}catch{return false}})()`,'Current quote consent is stored in its safe versioned format');
  const stored=await c.evaluate(`sessionStorage.getItem('dbc_checkout_draft_v1:guest')`);assert(stored&&!stored.includes('signature')&&!stored.includes('requestId'));
  const draft=JSON.parse(stored).fields;assert(draft.securityConsentContext.startsWith('checkout-consent-v2:'));
  assert.equal(draft.securityConsentContext.includes('draft-review@example.invalid'),false,'The consent fingerprint does not copy renter contact data into the checkout draft');
  assert.equal(draft.securityConsentContext.includes('"token"'),false,'The consent fingerprint never contains account credentials');
  const epoch=await c.evaluate('performance.timeOrigin');await c.cmd('Page.reload');await until(`performance.timeOrigin!==${epoch}&&document.readyState==='complete'`,'Reloaded checkout document');await ready();await ensureTimePickers();assert.equal(await c.evaluate(`document.querySelector('[data-testid=rental-agreement-checkbox]').checked`),true);
  assert.equal(await c.evaluate(`document.getElementById('co-sig').value`),'');
  let pickupId=await timePickerId(0);await until(`document.getElementById(${JSON.stringify(pickupId)})&&!document.getElementById(${JSON.stringify(pickupId)}).disabled`,'Reloaded time availability settles');
  await c.cmd('Page.bringToFront');
  await until(`!document.getElementById(${JSON.stringify(pickupId)}).disabled&&document.querySelector('[data-testid=checkout-calculation]')?.dataset.stockReady==='true'`,'Focus-triggered stock refresh settles');
  await c.evaluate(`document.getElementById(${JSON.stringify(pickupId)}).scrollIntoView({block:'center',behavior:'instant'});document.getElementById(${JSON.stringify(pickupId)}).focus()`);
  await until(`document.activeElement?.id===${JSON.stringify(pickupId)}&&!document.getElementById(${JSON.stringify(pickupId)}).disabled`,'Time trigger has keyboard focus');
  for(const key of ['ArrowDown','End','Enter']){await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key});await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key});if(key==='ArrowDown')await until(`!!document.querySelector('[role=listbox]')`,'Keyboard opens time choices');if(key==='End')await until(`document.getElementById(${JSON.stringify(pickupId)}).getAttribute('aria-activedescendant')?.endsWith('-13')`,'Keyboard selects final available time');}
  await until(`(()=>{const row=document.querySelector('[data-checkout-item-times] > button');return row?.getAttribute('aria-expanded')==='false'&&row.textContent.includes('22:00 → 18:00')})()`,'Keyboard choice is saved in the collapsed rental row');
  for(const width of [1440,390]){
   await c.cmd('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600});
   await ensureTimePickers();pickupId=await timePickerId(0);
   await until(`!document.getElementById(${JSON.stringify(pickupId)}).disabled`,'Saved time availability settles');
   await c.evaluate(`document.getElementById(${JSON.stringify(pickupId)}).scrollIntoView({block:'center',behavior:'instant'});document.getElementById(${JSON.stringify(pickupId)}).focus();document.getElementById(${JSON.stringify(pickupId)}).click()`);await delay(200);
   assert.equal(await c.evaluate('document.documentElement.scrollWidth>innerWidth'),false);
   const geometry=await c.evaluate(`(()=>{const e=document.querySelector('[role=listbox]').parentElement,r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight}})()`);assert(geometry.left>=0&&geometry.right<=geometry.w&&geometry.top>=0&&geometry.bottom<=geometry.h);
   const shot=await c.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(output+'/time-picker-'+width+'.png',Buffer.from(shot.data,'base64'));
   await c.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape'});await c.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape'});
   await until(`!document.querySelector('[role=listbox]')`,'Escape closes time choices');
   assert.equal(await c.evaluate(`!!document.querySelector('[role=listbox]')`),false);
  }
  console.log('PASS real checkout: signature preserves current-quote consent; signed-detail changes invalidate signature only; quote edits require renewed consent and clear old times; saved current-quote consent and time selections restore; no saved signature; custom picker keyboard/Escape/desktop/mobile placement. No payment submitted.');
 }catch(e){failure=e;console.error(e.message);console.error(await c.evaluate("JSON.stringify((()=>{const storage=(name,key)=>{try{return window[name].getItem(key)}catch{return null}};return {title:document.title,url:location.href,cart:storage('localStorage','dbc_cart_v1'),seed:storage('sessionStorage','draft-browser-seeded'),draft:(()=>{try{const d=JSON.parse(storage('sessionStorage','dbc_checkout_draft_v1:guest')||'null');return {keys:Object.keys(d?.fields??{}),hasConsent:typeof d?.fields?.securityConsentContext==='string',consentLength:d?.fields?.securityConsentContext?.length,consentPrefix:d?.fields?.securityConsentContext?.slice(0,24),agreed:d?.fields?.agreed}}catch{return null}})(),errors:[...document.querySelectorAll('[role=alert]')].map(e=>e.innerText),sig:!!document.getElementById('co-sig'),due:document.querySelector('[data-testid=checkout-due]')?.innerText,tail:document.querySelector('main')?.innerText.slice(-1200)}})())"));const shot=await c.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(output+'/failure.png',Buffer.from(shot.data,'base64'))}finally{c.close();await fetch(`${process.env.DBC_CDP_URL||'http://localhost:9224'}/json/close/${c.tabId}`)}
 if(failure)throw failure;
})().catch(e=>{console.error(e.stack);process.exitCode=1});
