const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replaceOnce(before, after) {
  const index = source.indexOf(before);
  if (index < 0 || source.indexOf(before, index + before.length) !== -1) throw Error(`Checkout fixture changed: ${before}`);
  source = source.slice(0, index) + after + source.slice(index + before.length);
}
replaceOnce('query:async()=>null', 'query:async(ref,args)=>window.__query(ref,args)');
replaceOnce('export function rentalPricingDays(){return 2}', 'export function rentalPricingDays(start,end){return window.__sameBillableDays?2:Math.round((end-start)/86400000)+1}');
replaceOnce("title:'Sony FX3 cinema camera'", "title:'Sony FX3 cinema camera | Search tags: FX 3, cinema'");
replaceOnce('window.__query=(ref,args)=>ref===', "window.__query=(ref,args)=>ref==='availability.forCart'?Object.fromEntries(args.items.map(item=>[item.listingId,{ok:true}])):ref===");
replaceOnce("const fixtureAction=window.__action;window.__action=ref=>async args=>{", "const fixtureAction=window.__action;window.__action=ref=>async args=>{if(ref==='sync.refreshCartStock'){window.__stockRefreshes=(window.__stockRefreshes||0)+1;if(window.__stockMode==='missing')return null;const grouped=window.__stockMode==='unavailable'?Object.fromEntries(args.items.map(item=>[item.listingId,{ok:false}])):await window.__query('availability.forCart',args);return grouped?{checkedAt:Date.now(),availability:grouped,lines:args.items.map(item=>grouped[item.listingId])}:null}");
replaceOnce("window.__action=ref=>ref==='sync.refreshCartStock'?async args=>({checkedAt:Date.now(),lines:args.items.map(()=>({ok:true}))}):original(ref);", "window.__action=original;");
replaceOnce('...item,total:item.total,dailyRate:item.listingId', "...item,total:item.end===Date.UTC(2030,10,8)?(item.listingId==='listing-camera'?270:94.5):item.end===Date.UTC(2030,10,12)?(item.listingId==='listing-camera'?560:196):item.total,dailyRate:item.listingId");
replaceOnce('const result=await fixtureAction(ref)(args);', "const result=await fixtureAction(ref)(args);if(ref==='checkout.priceQuote'&&window.__mismatchDurationQuote)return {...result,items:result.items.map((line,index)=>index===0?{...line,listingId:'wrong-listing'}:line)};");
replaceOnce('...line,start,end,total,pickupTime,returnTime}:line)', "...line,key:line.listingId+'|'+start+'|'+(Math.round((Date.parse(end)-Date.parse(start))/86400000)+1),start,end,days:Math.round((Date.parse(end)-Date.parse(start))/86400000)+1,total,pickupTime,returnTime}:line)");
replaceOnce('const notify=()=>{window.__cartLines=lines;listeners.forEach(listener=>listener())};export function useCart()', 'window.__visibleLines=lines;const notify=()=>{window.__visibleLines=lines;window.__cartLines=lines;listeners.forEach(listener=>listener())};window.__mutateBasketWithoutRender=()=>{lines=lines.map((line,index)=>index===1?{...line,total:line.total===91?92:91}:line);window.__cartLines=lines};window.__refreshBasket=notify;export function useCart()');
replaceOnce('()=>lines,()=>lines);const subtotal', '()=>window.__visibleLines,()=>window.__visibleLines);const subtotal');
replaceOnce('return{items:lines,subtotal,eligibleSubtotal:subtotal,checkoutScope:', 'return{hydrated:true,items:window.__visibleLines,subtotal,eligibleSubtotal:subtotal,checkoutScope:');
replaceOnce('.replace("return{items:lines", "return{hydrated:true,items:lines")', '.replace("return{items:window.__visibleLines", "return{hydrated:true,items:window.__visibleLines")');
replaceOnce('async updateDatesAsync(key,start,end,total,pickupTime,returnTime){lines=lines.map', 'async updateDatesAsync(key,start,end,total,pickupTime,returnTime,notice,options){if(window.__delayDateMutation)await new Promise(resolve=>window.__releaseDateMutation=resolve);if(options?.isCurrent&&!options.isCurrent())throw Error("Your pricing options changed. Check the dates again.");const snapshot=JSON.stringify(lines.map(({heroImage,imageSources,marketingOnly,...rental})=>({...rental,marketingOnly:marketingOnly??false})));if(options?.expectedBasket!==undefined&&snapshot!==options.expectedBasket)throw Error("Your basket changed. Check the times again.");lines=lines.map');
const marker = "  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid=\"checkout-item-thumbnail\"] img').length`)";
const index = source.indexOf(marker);
if (index < 0 || source.indexOf(marker, index + marker.length) !== -1) throw Error('Checkout offer capture point changed.');
source = source.slice(0, index) + `
  await until(\`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('3 days · £270.00')\`,'Real checkout offer checks stock and obtains the 3-day quote');
  assert(await browser.evaluate(\`window.__stockRefreshes>0\`),'The offer refreshes shared Rental Manager stock before displaying a quote');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]').getAttribute('aria-label')\`),'Add one rental day to Sony FX3 cinema camera','The day control announces the clean listing title');
  for (const width of [320,390,1440]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
    await wait(900);
    const targets=await browser.evaluate(\`(()=>{const root=document.querySelector('[data-testid="cart-duration-control"]'),buttons=[...root.querySelectorAll('button')];return{overflow:document.documentElement.scrollWidth>innerWidth,controls:buttons.map(button=>{const box=button.getBoundingClientRect();return{width:box.width,height:box.height,right:box.right}})}})()\`);
    assert(!targets.overflow&&targets.controls.every(box=>box.width>=44&&box.height>=44&&box.right<=width),\`Day controls remain touch-sized and contained at \${width}px: \${JSON.stringify(targets)}\`);
    const offerFonts=await browser.evaluate(\`[...document.querySelector('[data-testid="cart-duration-preview"]').querySelectorAll('p,button')].map(element=>({text:element.textContent,size:parseFloat(getComputedStyle(element).fontSize)}))\`);
    assert(offerFonts.every(({size})=>size>=12),\`Offer text remains readable at \${width}px: \${JSON.stringify(offerFonts)}\`);
    if(width===320){await browser.evaluate(\`document.querySelector('[data-testid="cart-duration-control"]').scrollIntoView({block:'center',behavior:'instant'})\`);fs.writeFileSync('/tmp/dbc-duration-control-320.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));}
  }
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert(await browser.evaluate(\`(()=>{const button=document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()\`),'The day control shows a visible keyboard focus indicator');
  assert.match(await browser.evaluate(\`document.querySelector('[data-testid="cart-duration-preview"]').innerText\`),/save £30\\.00 vs the daily rate/i,'The real checkout offer shows the three-day saving');
  await browser.evaluate(\`(()=>{window.__stockMode='missing';[...document.querySelectorAll('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 3 days')).click()})()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [role="alert"]')?.textContent.includes('Availability could not be checked')\`,'Missing stock response shows an actionable error');
  assert.equal(await browser.evaluate(\`window.__cartLines[0].days\`),2,'A missing stock result cannot apply the offer');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="cart-duration-control"] [role="alert"] button')?.textContent\`),'Try again','A failed explicit change exposes a clear retry action');
  await browser.evaluate(\`window.__stockMode=null;document.querySelector('[data-testid="cart-duration-control"] [role="alert"] button').click()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')\`,'A fresh offer is available after missing stock data');
  await browser.evaluate(\`(()=>{window.__stockMode='unavailable';[...document.querySelectorAll('[data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 3 days')).click()})()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [role="alert"]')?.textContent.includes('available stock')\`,'Confirmation rechecks stock');
  assert.equal(await browser.evaluate(\`window.__cartLines[0].days\`),2,'Unavailable extension is not applied');
  await browser.evaluate(\`window.__stockMode=null;document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]').click()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')\`,'Available offer can be requested again');
  const quoteCount=await browser.evaluate(\`window.__actions.filter(call=>call.ref==='checkout.priceQuote').length\`);
  await browser.evaluate(\`[...document.querySelectorAll('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 3 days')).click()\`);
  await until(\`window.__actions.filter(call=>call.ref==='checkout.priceQuote').length>\${quoteCount}\`,'Confirmation quote has started');
  await browser.evaluate(\`window.__mutateBasketWithoutRender()\`);
  try { await until(\`document.querySelector('[data-testid="cart-duration-control"] [role="alert"]')?.textContent.toLowerCase().includes('basket changed')\`,'An intervening basket update rejects the stale confirmation'); }
  catch (error) { console.error('Race state:',await browser.evaluate(\`({lines:window.__cartLines,alerts:[...document.querySelectorAll('[role="alert"]')].map(node=>node.textContent),actions:window.__actions.filter(call=>call.ref==='checkout.priceQuote').slice(-3)})\`)); throw error; }
  assert.equal(await browser.evaluate(\`window.__cartLines[0].days\`),2,'Stale quote cannot extend the original line');
  assert.equal(await browser.evaluate(\`window.__cartLines[1].total\`),91,'Stale quote preserves the intervening basket edit');
  await browser.evaluate(\`window.__refreshBasket()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')\`,'The offer refreshes against the changed basket');
  await browser.evaluate(\`[...document.querySelectorAll('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 3 days')).click()\`);
  try { await until(\`window.__cartLines[0].days===3\`,'Applying the quote changes only the chosen item'); }
  catch (error) { console.error('Offer state:',await browser.evaluate(\`({lines:window.__cartLines,alerts:[...document.querySelectorAll('[data-testid="cart-duration-control"] [role="alert"]')].map(node=>node.textContent)})\`)); throw error; }
  assert.equal(await browser.evaluate(\`window.__cartLines[0].total\`),270,'Applying uses the freshly quoted total');
  assert.equal(await browser.evaluate(\`window.__cartLines[1].days\`),2,'The other rental duration stays unchanged');
  assert.match(await browser.evaluate(\`document.querySelector('[data-testid="cart-third-day-applied"]')?.textContent??''\`),/3-day price applied.*save £30.00/i,'The saving remains visible after the real cart rekeys the changed line');
  await browser.evaluate(\`window.__mutateBasketWithoutRender();window.__refreshBasket()\`);
  await until(\`!document.querySelector('[data-testid="cart-third-day-applied"]')\`,'A changed basket clears the old saving rather than claiming a stale quote');
  await browser.evaluate(\`(()=>{window.__sameBillableDays=true;window.__cartLines[0].days=2;window.__cartLines[0].start='2027-03-26';window.__cartLines[0].end='2027-03-27';window.__cartLines[0].pickupTime='10:00';window.__cartLines[0].returnTime='11:00';window.__refreshBasket()})()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('28 Mar 2027 · 2 billable days')\`,'An extension that remains two billable days explains the new return date');
  await browser.evaluate(\`[...document.querySelectorAll('[data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply new return date')).click()\`);
  await until(\`window.__cartLines[0].end==='2027-03-28'\`,'An unchanged billable-day count still extends, rather than shortens, the rental');
  await browser.evaluate(\`(()=>{window.__sameBillableDays=false;window.__cartLines[0]={...window.__cartLines[0],start:'2030-11-06',end:'2030-11-11',days:6,total:500};window.__refreshBasket()})()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('7 days · £560.00')\`,'A six-day checkout line surfaces its authoritative seven-day quote');
  assert.match(await browser.evaluate(\`document.querySelector('[data-testid="cart-duration-control"]').innerText\`),/save £140\\.00 vs the daily rate/i,'The seven-day offer displays its quoted saving against the daily rate');
  await browser.evaluate(\`[...document.querySelectorAll('[data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 7 days')).click()\`);
  await until(\`window.__cartLines[0].days===7\`,'Applying the seven-day quote updates the checkout line');
  assert.equal(await browser.evaluate(\`window.__cartLines[0].total\`),560,'The seven-day offer applies the verified quote rather than a client-side estimate');
  console.log('PASS real checkout three- and seven-day offers: stock recheck, authoritative quote and per-line apply');
  return;
` + source.slice(index);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
