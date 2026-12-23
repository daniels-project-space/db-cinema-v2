const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-individual-times-'));
  const entry = `
    import React,{useRef,useState} from 'react';
    import{createRoot}from'react-dom/client';
    import{CartItemTimes}from'./src/components/cart/CartItemTimes';
    import{assertReplacementSnapshot}from'./shared/cartReplacementSet';
    import{needsClockRepair,nextBasketPickupExpiry}from'./shared/checkoutTimeSelection';
    const sameDay=location.search.includes('same-day');
    const mixed=location.search.includes('shared-mixed');
    const shared=mixed||location.search.includes('shared-overnight');
    const forward=location.search.includes('forward');
    const accessoryCase=location.search.includes('with-accessory');
    const oldClocks=location.search.includes('old-clocks');
    const elapsedClocks=location.search.includes('elapsed-clocks');
    const lateTab=location.search.includes('open-tab');
    const pastDates=location.search.includes('past-dates');
    const cutoff=Date.parse('2030-11-06T10:15:00Z');
    const deliveryLegs=new URLSearchParams(location.search).get('delivery');
    const initial={key:'camera',listingId:'camera',title:'Camera | Search tags: FX 3, cinema',start:'2030-11-06',end:sameDay?'2030-11-06':'2030-11-07',days:sameDay?1:2,total:200,deposit:0,...(sameDay||shared||accessoryCase?{pickupTime:'11:00',returnTime:forward?'12:00':'13:00'}:{})};
    const accessory={...initial,key:'cage',listingId:'cage',title:'Discounted cage',offerType:'checkout-accessory-v1'};
    const slots=['09:00','10:00','11:00','12:00','13:00'];
    const validPairs=[
      {pickupTime:'09:00',returnTime:'10:00'},
      {pickupTime:'10:00',returnTime:'11:00'},
      {pickupTime:'11:00',returnTime:'12:00'},
      {pickupTime:'11:00',returnTime:'13:00'},
      {pickupTime:'12:00',returnTime:'13:00'},
      ...(!mixed?[{pickupTime:'11:00',returnTime:'09:00'}]:[]),
    ];
    function OldClockFixture() {
      const [items,setItems]=useState(pastDates ? [
        {...initial,start:'2030-11-05',end:'2030-11-05',pickupTime:'09:00',returnTime:'12:00'},
      ] : elapsedClocks ? [
        {...initial,end:initial.start,pickupTime:'09:00',returnTime:'13:00'},
        {...initial,key:'lens',listingId:'lens',title:'Lens',end:initial.start,pickupTime:'10:15',returnTime:'12:00'},
      ] : [
        {...initial,pickupTime:'08:00',returnTime:'12:00'},
        {...initial,key:'lens',listingId:'lens',title:'Lens',end:'2030-11-08',pickupTime:'11:00',returnTime:'23:00'},
      ]);
      const [clock, setClock]=useState(lateTab ? cutoff-60_000 : cutoff);
      window.advanceClock=()=>setClock(cutoff);
      window.nextPickupExpiry=nextBasketPickupExpiry(items,clock);
      const currentItems=useRef(items);
      window.cart={items,membership:null,promo:null,checkoutScope:'guest',async updateDatesAsync(key,start,end,total,pickupTime,returnTime,notice,options){
        if (notice?.includes('outside our London hours') || notice?.includes('pickup time has passed')) {
          (window.clockRepairs??=[]).push(key);
          await new Promise(resolve=>setTimeout(resolve,80));
        }
        assertReplacementSnapshot(currentItems.current,options.expectedBasket);
        currentItems.current=currentItems.current.map(line=>line.key===key?{...line,start,end,total,pickupTime,returnTime}:line);
        setItems(currentItems.current);
      }};
      const clockRepairCutoff=elapsedClocks||pastDates?clock:undefined;
      const firstClockRepairKey=items.find(item=>needsClockRepair(item,clockRepairCutoff))?.key;
      return items.map(item=><CartItemTimes key={item.key} item={item} initiallyExpanded quoteEnabled clockRepairCutoff={clockRepairCutoff} firstClockRepairKey={firstClockRepairKey} />);
    }
    function Fixture() {
      const[item,setItem]=useState(initial);
      const[hasAccessory,setHasAccessory]=useState(accessoryCase);
      const[scope,setScope]=useState('guest');
      window.changeScope=setScope;
      const[email,setEmail]=useState('guest@example.com');
      window.changeEmail=setEmail;
      const save=(start,end,total,pickupTime,returnTime,notice)=>{
        setItem({...item,start,end,total,pickupTime,returnTime});
        window.saved={pickupTime,returnTime,total,notice};
      };
      window.cart={
        items:shared?[item,{...item,key:'lens',listingId:'lens',end:mixed?item.start:item.end}]:hasAccessory?[item,accessory]:[item],
        membership:null,promo:null,checkoutScope:scope,
        async removeManyAsync(keys,expected,isCurrent){assertReplacementSnapshot(window.cart.items,expected.basket);if(expected.scope!=='guest'||keys.join(',')!=='cage'||!isCurrent?.())throw Error('wrong recovery basket');window.removeCalls=(window.removeCalls??0)+1;if(window.delayRemove)await new Promise(resolve=>window.finishRemoval=resolve);if(!isCurrent())throw Error('checkout changed');setHasAccessory(false)},
        async updateDatesAsync(key,start,end,total,pickupTime,returnTime,notice){save(start,end,total,pickupTime,returnTime,notice)},
        async updateAllTimesAsync(pickupTime,returnTime,totals,notice){save(item.start,item.end,totals[0],pickupTime,returnTime,notice)},
      };
      return <CartItemTimes item={item} customerEmail={email} onNotice={notice=>window.durationNotice=notice} delivery={Boolean(deliveryLegs)} deliveryLegs={deliveryLegs??undefined} initiallyExpanded quoteEnabled useSharedTimes={shared} commonSlots={shared?{stockStatus:'fresh',validPairs,pickupBoundarySlots:slots,returnBoundarySlots:slots}:undefined}/>;
    }
    createRoot(document.getElementById('root')).render(oldClocks||elapsedClocks||pastDates?<OldClockFixture/>:<Fixture/>);
  `;
  const modules = {
    'next/link': `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
    'convex/react': `import{assertNewRentalPickups}from'./shared/newRentalDates';
      export const useQuery=(_query,args)=>{
        if(location.search.includes('no-more-slots'))return{stockStatus:'fresh',available:0,pickupSlots:[],returnSlots:[],validPairs:[]};
        if(location.search.includes('elapsed-clocks')){
          const pickupTime=args?.listingId==='camera'?'12:00':'11:00',returnTime=args?.listingId==='camera'?'13:00':'12:00';
          return{stockStatus:'fresh',available:1,pickupSlots:[pickupTime],returnSlots:[returnTime],validPairs:[{pickupTime,returnTime}]};
        }
        return {stockStatus:'fresh',available:1,pickupSlots:['09:00','10:00','11:00','12:00'],returnSlots:['10:00','11:00','12:00','13:00'],validPairs:[{pickupTime:'09:00',returnTime:'10:00'},{pickupTime:'10:00',returnTime:'12:00'},{pickupTime:'11:00',returnTime:'12:00'},{pickupTime:'11:00',returnTime:'13:00'},{pickupTime:'12:00',returnTime:'13:00'}]};
      };
      export const useConvex=()=>({query:async()=>null});
      export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>[key,useQuery(query,args)]));
      export const useAction=()=>async args=>{
        window.quotes=(window.quotes||0)+1;window.lastQuote=args;
        if(location.search.includes('elapsed-clocks'))assertNewRentalPickups(args.items, Date.parse('2030-11-06T10:15:00Z'));
        if(window.delayQuote)await new Promise(resolve=>window.resolveQuote=resolve);
        const accessory=args.items.findIndex(item=>item.offerType==='checkout-accessory-v1');
        if(accessory>=0&&args.items[0].returnTime!==args.items[accessory].returnTime)throw Object.assign(Error('Server Error'),{data:{code:'ACCESSORY_OFFER_CHANGED',message:'A selected accessory no longer matches the equipment or rental times.',lineIndices:[accessory]}});
        return{items:args.items.map((item,index)=>({...item,listingId:window.wrongQuote&&index===0?'other-listing':item.listingId,total:180}))};
      }`,
    '@cvx/_generated/api': `export const api={checkout:{priceQuote:'quote'},availability:{forTimeSlots:'slots'},sync:{refreshCartDurationStock:'refreshStock'}}`,
    './CartProvider': `export const useCart=()=>window.cart`,
    '@/components/account/AccountProvider': `export const useAccount=()=>({token:null,me:null})`,
    '@/components/SmartImage': `export function SmartImage(){return null}`,
    '@/lib/site': `export const PICKUP_SLOTS=['09:00','10:00','11:00','12:00','13:00']`,
  };
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(directory,'fixture.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},alias:{'@':path.join(root,'src')},plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(next\/link|convex\/react|@cvx\/_generated\/api|\.\/CartProvider|@\/components\/account\/AccountProvider|@\/components\/SmartImage|@\/lib\/site)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:modules[args.path]}))}}]});
  const server = http.createServer((request,response) => {
    if (request.url === '/fixture.js') { response.setHeader('Content-Type','text/javascript'); response.end(fs.readFileSync(path.join(directory,'fixture.js'))); }
    else if (request.url === '/fixture.css') { response.setHeader('Content-Type','text/css'); response.end(fs.readFileSync(path.join(directory,'fixture.css'))); }
    else response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script>window.addEventListener("error",event=>{window.fixtureError=event.error?.stack||event.message})</script><script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const profile = path.join(directory,'chrome');
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;
  let browser;
  try {
    for(let attempt=0;attempt<100&&!fs.existsSync(path.join(profile,'DevToolsActivePort'));attempt++) await wait(100);
    process.env.DBC_CDP_URL='http://127.0.0.1:'+global.__dbcLaunch0.port;
    browser=await connect(); await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable');
    async function until(expression){for(let attempt=0;attempt<100;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error('Timed out: '+expression+'; error: '+await browser.evaluate('window.fixtureError || document.body.innerText')+'; pickers: '+JSON.stringify(await browser.evaluate(`[...document.querySelectorAll('[role=combobox]')].map(button=>({id:button.id,disabled:button.disabled,expanded:button.getAttribute('aria-expanded')}))`)))}
    async function select(index,time){await browser.evaluate(`(()=>{const picker=document.querySelectorAll('[role=combobox]')[${index}];if(!picker)throw new Error('No time picker at index ${index}; visible pickers: '+document.querySelectorAll('[role=combobox]').length);picker.click()})()`);await until(`!!document.querySelector('[role=listbox]')`);await browser.evaluate(`(()=>{const option=[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='${time}');if(!option)throw new Error('No time option ${time}; available: '+[...document.querySelectorAll('[role=option]')].map(node=>node.textContent).join(','));option.click()})()`)}
    async function selectItem(itemKey,labelPrefix,time){await browser.evaluate(`(()=>{const line=document.querySelector('[data-checkout-item-times="${itemKey}"]');if(!line)throw new Error('No checkout line ${itemKey}');const controls=[...line.querySelectorAll('[role=combobox]')];const labelOf=node=>(node.getAttribute('aria-labelledby')||'').split(' ').map(id=>document.getElementById(id)?.textContent.trim()||'').join(' ');const picker=controls.find(node=>labelOf(node).startsWith(${JSON.stringify(labelPrefix)}));if(!picker)throw new Error('No ${labelPrefix} time picker for ${itemKey}; found: '+controls.map(labelOf).join(' | '));picker.click()})()`);await until(`!!document.querySelector('[role=listbox]')`);await browser.evaluate(`(()=>{const option=[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='${time}');if(!option)throw new Error('No time option ${time}; available: '+[...document.querySelectorAll('[role=option]')].map(node=>node.textContent).join(','));option.click()})()`)}
    for (const [scenario, labels] of [
      ['pickup-labels', ['Pickup · 6 Nov', 'Return · 7 Nov']],
      ['delivery=one_way', ['Delivery · 6 Nov', 'Return · 7 Nov']],
      ['delivery=round_trip', ['Delivery · 6 Nov', 'Collection · 7 Nov']],
    ]) {
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
      await until(`location.search===${JSON.stringify('?' + scenario)}&&document.querySelectorAll('[role=combobox]').length===2`);
      const actual = await browser.evaluate(`[...document.querySelectorAll('[role=combobox]')].map(button=>document.getElementById(button.getAttribute('aria-labelledby').split(' ')[0]).textContent)`);
      assert.deepEqual(actual, labels, `The ${scenario} time controls identify who handles each leg`);
      if (scenario === 'pickup-labels') {
        const picker = `document.querySelector('[role=combobox]')`;
        await browser.evaluate(`${picker}.focus()`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End'});
        await until(`${picker}.getAttribute('aria-expanded')==='true'`);
        const active = await browser.evaluate(`(() => {
          const button=${picker};
          const options=[...document.querySelectorAll('[role="option"]:not([aria-disabled="true"])')];
          return {id:button.getAttribute('aria-activedescendant'),last:options.at(-1)?.id,optionCount:options.length,focused:document.activeElement===button};
        })()`);
        assert(active.optionCount>1,'The keyboard fixture has multiple available hours');
        assert.equal(active.id,active.last,'End from the closed combobox opens on the last available hour');
        assert(active.focused,'The time trigger keeps keyboard focus');
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
        await until(`${picker}.getAttribute('aria-expanded')==='false'`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Home',code:'Home'});
        await until(`${picker}.getAttribute('aria-expanded')==='true'`);
        assert.equal(await browser.evaluate(`document.getElementById(${picker}.getAttribute('aria-activedescendant')).id`),
          await browser.evaluate(`document.querySelector('[role="option"]:not([aria-disabled="true"])').id`),'Home from the closed combobox opens on the first available hour');
        assert.equal(await browser.evaluate('window.quotes||0'),0,'Keyboard navigation alone does not submit a time or quote');
      }
    }
    for(const first of ['pickup','return']){
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${first}`});await until(`document.querySelectorAll('[role=combobox]').length===2`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-checkout-item-times] [title]').getAttribute('title')`),'Camera','Item times show the clean display title, including its tooltip');
      await select(first==='pickup'?0:1,first==='pickup'?'10:00':'12:00');
      await until(first==='pickup'?`window.saved?.pickupTime==='10:00'`:`window.saved?.returnTime==='12:00'`);
      assert.equal(await browser.evaluate('window.quotes||0'),0,'A partial selection does not pretend to have an authoritative updated price');
      await select(first==='pickup'?1:0,first==='pickup'?'12:00':'10:00');
      await until(`window.saved?.pickupTime==='10:00'&&window.saved?.returnTime==='12:00'&&window.saved.total===180`);
      assert.equal(await browser.evaluate('window.quotes'),1,'A completed time pair is priced by checkout before saving');
      assert.equal(await browser.evaluate('window.lastQuote.items[0].title'),'Camera | Search tags: FX 3, cinema','The original listing title remains unchanged in the pricing request');
      assert.equal(await browser.evaluate('window.lastQuote.customerEmail'),'guest@example.com','Time changes use the guest checkout email');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?keyboard-save`});
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(0,'10:00');
    await until(`window.saved?.pickupTime==='10:00'&&!document.querySelectorAll('[role=combobox]')[1]?.disabled`);
    await browser.evaluate('window.wrongQuote=true');
    await select(1,'12:00');
    await until(`document.querySelector('[data-checkout-item-times] [role=alert]')?.textContent.includes('does not match the items in your kit')`);
    assert.equal(await browser.evaluate('window.saved?.returnTime || null'),null,'A same-length quote for another listing cannot overwrite the saved selection');
    await browser.evaluate('window.wrongQuote=false');
    await browser.evaluate(`document.querySelectorAll('[role=combobox]')[1].focus()`);
    for (const key of ['ArrowDown','End','Enter']) {
      await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key});
      await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key});
      if(key==='ArrowDown')await until(`!!document.querySelector('[role=listbox]')`);
    }
    await until(`window.saved?.returnTime==='13:00'&&document.querySelector('[data-checkout-item-times] > button')?.getAttribute('aria-expanded')==='false'`);
    assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('[data-checkout-item-times] > button')`),true,'After saving and collapsing the time controls, keyboard focus returns to the rental row');
    await browser.evaluate(`document.querySelector('[data-checkout-item-times] > button').click();window.delayQuote=true`);
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await browser.evaluate(`document.querySelectorAll('[role=combobox]')[1].focus()`);
    await select(1,'12:00');
    await until('!!window.resolveQuote');
    await browser.evaluate(`(()=>{const later=document.createElement('button');later.id='later-control';document.body.append(later);later.focus();window.resolveQuote()})()`);
    await until(`window.saved?.returnTime==='12:00'&&document.querySelector('[data-checkout-item-times] > button')?.getAttribute('aria-expanded')==='false'`);
    assert.equal(await browser.evaluate(`document.activeElement.id`),'later-control','A delayed schedule save does not steal focus from the renter’s new control');
    for (const scenario of ['same-day', 'shared-mixed']) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
      await until(`document.querySelectorAll('[role=combobox]').length===2`);
      await browser.evaluate(`document.querySelectorAll('[role=combobox]')[1].click()`);
      await until(`!!document.querySelector('[role=listbox]')`);
      for (const time of ['10:00', '11:00']) {
        assert.equal(await browser.evaluate(`[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='${time}')?.getAttribute('aria-disabled')`), 'true', `${scenario} blocks return at ${time} after an 11:00 pickup`);
        await browser.evaluate(`[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='${time}').click()`);
      }
      assert.equal(await browser.evaluate('window.quotes||0'), 0, 'Invalid return options cannot shift pickup or request a new quote');
      assert.equal(await browser.evaluate(`!!document.querySelector('[role=listbox]')`), true, 'An invalid return leaves the list open');
      await browser.evaluate(`[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='12:00').click()`);
      await until(`window.saved?.pickupTime==='11:00'&&window.saved?.returnTime==='12:00'`);
      assert.equal(await browser.evaluate('window.quotes'),1,'A later valid pair is priced once before saving');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?shared-overnight`});
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(1,'09:00');
    await until(`window.saved?.pickupTime==='11:00'&&window.saved?.returnTime==='09:00'`);
    await until(`window.durationNotice?.includes('1 rental day')`);
    assert.match(await browser.evaluate('window.durationNotice'), /Price updated.*24 hours/, 'A shared change explains the updated billable duration');
    for (const scenario of ['same-day-forward', 'shared-mixed-forward']) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
      await until(`document.querySelectorAll('[role=combobox]').length===2`);
      await select(0,'12:00');
      await until(`window.saved?.pickupTime==='12:00'&&window.saved?.returnTime==='13:00'`);
      assert.equal(await browser.evaluate('window.quotes'),1,'Moving pickup forward still finds and prices a later return');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?with-accessory`});
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(1,'12:00');
    await until(`document.querySelector('[data-testid="checkout-accessory-recovery"]')?.innerText.includes('Discounted cage')`);
    assert.equal(await browser.evaluate(`window.cart.items[0].returnTime`),'13:00','A rejected proposed time keeps the current valid basket');
    assert.equal(await browser.evaluate(`window.cart.items.length`),2,'The incompatible edit cannot remove an accessory');
    await browser.evaluate(`window.delayRemove=true;const schedule=window.setTimeout;window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?90:ms,...args);document.querySelector('[data-testid="checkout-accessory-recovery"] button').click()`);
    await until(`document.querySelector('[data-testid="checkout-accessory-recovery"] button')?.textContent.includes('Checking basket')`);
    assert(await browser.evaluate(`document.querySelector('[data-testid="checkout-accessory-recovery"] button').disabled&&window.removeCalls===1&&window.cart.items.length===2`),'A slow accessory removal is shown once while its original result is pending');
    for (const width of [320,1280]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:820,deviceScaleFactor:1,mobile:width<600});
      const card=await browser.evaluate(`(()=>{
        const element=document.querySelector('[data-testid="checkout-accessory-recovery"]');
        const bounds=element.getBoundingClientRect();
        return {fits:bounds.left>=0&&bounds.right<=innerWidth&&element.scrollWidth<=element.clientWidth+1,label:document.getElementById(element.getAttribute('aria-labelledby'))?.textContent};
      })()`);
      assert.deepEqual(card,{fits:true,label:'Accessory offer changed'});
    }
    await browser.evaluate('window.finishRemoval()');
    await until(`window.cart.items.length===1&&window.cart.items[0].key==='camera'`);
    await select(1,'12:00');
    await until(`window.saved?.returnTime==='12:00'&&window.saved.total===180`);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?with-accessory`});
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(1,'12:00');
    await until(`!!document.querySelector('[data-testid="checkout-accessory-recovery"] button')`);
    await browser.evaluate(`window.delayRemove=true;document.querySelector('[data-testid="checkout-accessory-recovery"] button').click()`);
    await until(`typeof window.finishRemoval==='function'`);
    await browser.evaluate(`window.changeScope('account:another')`);
    await until(`window.cart.checkoutScope==='account:another'`);
    await browser.evaluate(`window.finishRemoval()`);
    await wait(100);
    assert.equal(await browser.evaluate(`window.cart.items.length`),2,'An accessory removal queued for the old checkout cannot change the new checkout');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?race`});await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(0,'10:00');await until(`window.saved?.pickupTime==='10:00'`);
    await browser.evaluate('window.delayQuote=true');await select(1,'12:00');await until('!!window.resolveQuote');
    await browser.evaluate(`window.changeEmail('other@example.com')`);await wait(100);await browser.evaluate('window.resolveQuote()');
    await until(`document.body.innerText.includes('Your checkout details changed')`);
    assert.notEqual(await browser.evaluate('window.saved?.total'),180,'An old email quote cannot overwrite the basket');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?race`});
    await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(0,'10:00');await until(`window.saved?.pickupTime==='10:00'`);
    await browser.evaluate(`window.delayQuote=true;window.originalQuoteTimeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.originalQuoteTimeout(fn,ms===20000?140:ms,...args)`);
    await select(1,'12:00');
    await until(`document.body.innerText.includes('Checking the price took too long')`);
    assert.notEqual(await browser.evaluate('window.saved?.returnTime'),'12:00','A stalled quote preserves the last saved times');
    await browser.evaluate(`window.setTimeout=window.originalQuoteTimeout;window.delayQuote=false`);
    await select(1,'13:00');
    await until(`window.saved?.returnTime==='13:00'`);
    await browser.evaluate('window.resolveQuote()');
    assert.equal(await browser.evaluate('window.saved?.returnTime'),'13:00','The late quote cannot replace the saved retry');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?old-clocks`});
    await until(`window.cart?.items[0]?.pickupTime===undefined&&window.cart?.items[0]?.returnTime==='12:00'&&window.cart?.items[1]?.pickupTime==='11:00'&&window.cart?.items[1]?.returnTime===undefined`);
    assert.deepEqual(await browser.evaluate('window.clockRepairs'),['camera','lens'],'Old clocks are cleared sequentially using a fresh basket snapshot');
    assert.equal(await browser.evaluate('window.quotes||0'),0,'Clearing old times does not claim an updated price');
    await select(0,'10:00');
    await until(`window.cart.items[0].pickupTime==='10:00'`);
    await selectItem('lens','Return','13:00');
    await until(`window.cart.items[1].returnTime==='13:00'`);
    assert.deepEqual(await browser.evaluate(`window.lastQuote.items.map(({pickupTime,returnTime})=>({pickupTime,returnTime}))`),[{pickupTime:'10:00',returnTime:'12:00'},{pickupTime:'11:00',returnTime:'13:00'}],'Both lines can be repriced once one valid clock replaces each old time');
    for (const scenario of ['elapsed-clocks','elapsed-clocks-open-tab']) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
      if (scenario.endsWith('open-tab')) {
        await until(`window.cart?.items[0]?.pickupTime===undefined&&window.cart?.items[1]?.pickupTime==='10:15'`);
        assert.equal(await browser.evaluate('window.nextPickupExpiry'),Date.parse('2030-11-06T10:15:00Z'),'The pending minute-level pickup is the next recovery deadline');
        await browser.evaluate('window.advanceClock()');
      }
      await until(`window.cart?.items.length===2&&window.cart.items.every(line=>line.pickupTime===undefined)`);
      assert.deepEqual(await browser.evaluate('window.clockRepairs'),['camera','lens'],'Elapsed pickups are cleared in basket order');
      assert.deepEqual(await browser.evaluate('window.cart.items.map(line=>line.returnTime)'),['13:00','12:00'],'Future returns remain selected');
      assert.equal(await browser.evaluate('window.quotes||0'),0,'Automatic repair never quotes the elapsed schedule');
      await select(0,'12:00');
      await until(`window.cart.items[0].pickupTime==='12:00'`);
      await selectItem('lens','Pickup','11:00');
      await until(`window.cart.items[1].pickupTime==='11:00'`);
      assert.equal(await browser.evaluate('window.quotes'),2,'Individual quotes now succeed without any shared pair');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?elapsed-clocks-no-more-slots`});
    await until(`window.cart?.items.every(line=>line.pickupTime===undefined)&&document.body?.innerText.includes('No pickup time is available on these dates')`);
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('a[href="/cart"]')].some(link=>link.textContent==='Change dates in your basket')`),true);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?past-dates`});
    await until(`document.body?.innerText.includes('This pickup date has passed')`);
    assert.equal(await browser.evaluate('window.cart.items[0].pickupTime'),'09:00','The elapsed date remains explicit for manual rescheduling');
    assert.equal(await browser.evaluate('window.clockRepairs'),undefined,'An elapsed date does not get rewritten automatically');
    console.log('PASS individual checkout times: fulfilment labels, same-day return guards, overnight returns, stale quotes, old-clock repair, and recovery from elapsed pickups with disjoint times.');
  } finally {
    if(browser)browser.close();if(chrome.exitCode===null){const stopped=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await stopped}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
