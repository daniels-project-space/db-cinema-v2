const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {CartItemDates} from './src/components/cart/CartItemDates';
    import {CartDrawer} from './src/components/cart/CartDrawer';
    window.fixtureAccount={me:{_id:'member',email:'member@example.invalid'},token:'token',loading:false};
    window.fixtureCart={checkoutScope:'account:member',membership:{tier:'studio',intro:'none',termsAccepted:true},promo:'FIRST',isOpen:true,items:[
      {key:'camera',listingId:'camera',title:'FX3',slug:'camera',start:'2030-11-06',end:'2030-11-08',days:3,total:300,deposit:0},
      {key:'accessory',listingId:'accessory',title:'FX3 cage',slug:'accessory',start:'2030-11-06',end:'2030-11-08',days:3,total:30,deposit:0,minimumRentalDays:3,offerType:'accessory-offer'}
    ]};
    if(location.search.includes('duplicate')) {
      const original=window.fixtureCart.items[0];
      window.fixtureCart.items=[original,{...original,key:'camera-copy'}];
      window.fixtureCart.removeAsync=async key=>{
        window.fixtureCart.items=window.fixtureCart.items.filter(item=>item.key!==key);
        window.render();
      };
    }
    if(location.search.includes('marketing')) window.fixtureCart.items[0].marketingOnly=true;
    const repairing=location.pathname.startsWith('/repair');
    if(location.pathname==='/repair'){
      window.fixtureCart.items[0]={...window.fixtureCart.items[0],start:'2020-03-01',end:'2020-03-03',pickupTime:'10:00',returnTime:'11:00'};
      window.fixtureCart.items[1]={...window.fixtureCart.items[1],start:'2020-04-04',end:'2020-04-06',pickupTime:'12:00',returnTime:'13:00'};
    }else if(location.pathname==='/repair-clocks'){
      const camera=window.fixtureCart.items[0];
      window.fixtureCart.items[0]={...camera,end:camera.start,pickupTime:'17:00',returnTime:'11:00'};
      window.fixtureCart.items[1]={...window.fixtureCart.items[1],pickupTime:'10:00',returnTime:'23:00'};
    }
    window.fixtureCart.updateDatesAsync=async(...args)=>{
      window.updateArgs=args;
      const {checkoutPaymentFingerprint}=await import('./src/lib/checkoutResume');
      const options=args[7];
      if(checkoutPaymentFingerprint(window.fixtureCart.items,window.fixtureCart.membership,window.fixtureCart.promo,window.fixtureCart.checkoutScope)!==options.expectedPricing)throw Error('Your pricing options changed. Check the dates again.');
      window.saved=true;
      if(repairing){
        const [key,start,end,total,pickupTime,returnTime]=args;
        window.fixtureCart.items=window.fixtureCart.items.map(item=>item.key===key?{...item,start,end,total,pickupTime,returnTime}:item);
        window.render();
      }
    };
    window.fixtureQuoteEnabled=true;
    const root=createRoot(document.getElementById('root'));
    window.render=()=>root.render(repairing
      ? window.fixtureCart.items.map(item=><CartItemDates key={item.key} item={item} quoteEnabled={window.fixtureQuoteEnabled}/>)
      : location.pathname==='/drawer'?<CartDrawer/>:<CartItemDates item={window.fixtureCart.items[1]} quoteEnabled={window.fixtureQuoteEnabled}/>);
    window.render();
  `;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider)$/},args=>({path:args.path,namespace:'mock'}));
    build.onResolve({filter:/^@\/components\/plans\/SavedShootKits$/},()=>({path:'savedKits',namespace:'mock'}));
    build.onResolve({filter:/^\.\/CartProvider$/},args=>/\/(CartItemDates|CartDrawer)\.tsx$/.test(args.importer)?{path:'cart',namespace:'mock'}:null);
    build.onResolve({filter:/^(next\/link|@\/components\/(SmartImage|icons)|\.\.?\/(CheckoutStatus|CheckoutMembership|useBasketPrice|useAsyncCartAction|CartThirdDayOffer|BasketRecoveryConsent|BasketVersionRecovery|GuestBasketTransfer))$/},args=>args.importer.endsWith('/CartDrawer.tsx')?{path:'drawer',namespace:'mock'}:null);
    const convexMock = `
      import {useEffect,useRef,useSyncExternalStore} from 'react';
      import {assertNewRentalPickups} from './shared/newRentalDates';
      import {isAllowedReturnTime} from './shared/rentalWindow';
      const available={lines:[{ok:true},{ok:true}]};
      const listeners=new Set();
      const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener)};
      window.fit=available;
      window.setFit=result=>{window.fit=result;for(const listener of listeners)listener()};
      window.fitSubscriptions=[];
      export function useQueries(requests){
        const fit=useSyncExternalStore(subscribe,()=>window.fit);
        const previous=useRef();
        const current=JSON.stringify(requests.fit?.args??null);
        if(!location.pathname.startsWith('/repair')&&requests.fit&&previous.current?.key===current&&previous.current.requests!==requests)throw Error('Date stock query changed identity without changing arguments');
        previous.current={key:current,requests};
        const active=!!requests.fit;
        useEffect(()=>{window.fitSubscriptions.push(active)},[active]);
        return active?{fit}:{};
      }
      export const useConvex=()=>({query:async(_ref,args)=>{
        window.stockReadCalls=(window.stockReadCalls??0)+1;
        window.stockReadArgs=args;
        if(window.finalReadFailed)throw Error('Missing stock query');
        if(window.deferFinalRead)await new Promise(resolve=>window.finishFinalRead=resolve);
        return window.finalFit??available;
      }});
      export const useMutation=()=>async()=>null;
      export const useQuery=()=>undefined;
      export const useAction=ref=>async args=>{
        if(String(ref)==='checkout.priceQuote'){
          window.quoteArgs=args;
          if(location.pathname.startsWith('/repair')){
            assertNewRentalPickups(args.items);
            for(const line of args.items){
              if([line.pickupTime,line.returnTime].some(time=>time&&!isAllowedReturnTime(time)))throw Error('Choose a time within London hours.');
              if(line.start===line.end&&line.pickupTime&&line.returnTime&&line.returnTime<=line.pickupTime)throw Error('Choose a return after pickup.');
            }
          }
          if(window.deferQuote)await new Promise(resolve=>window.finishQuote=resolve);
          return {items:args.items.map((line,index)=>({...line,total:index===1?28:300}))};
        }
        window.refreshCalls=(window.refreshCalls??0)+1;
        return {checkedAt:Date.now()};
      };
    `;
    const drawerMock = `
      export default function Link({children,...props}){return <a {...props}>{children}</a>}
      export const useCheckoutStatus=()=>({enabled:window.fixtureQuoteEnabled,loading:false,cancellationProtection:false});
      export const useBasketPrice=()=>({quote:/marketing|retired/.test(location.search)?{items:[{total:270},{total:30}],subtotal:300,combinedTotalDue:266,depositAmount:0,membershipSignupOfferSaving:12,membershipCreditApplied:18,totalReduction:34,sameDayFee:10,creditApplied:18,membershipFee:19}:null,recommendations:[],unavailableListingIndices:location.search.includes('retired')?[0]:[],error:null,loading:false});
      export const useAsyncCartAction=()=>({run:operation=>operation(),pending:false,error:null});
      export const SmartImage=()=>null,IconX=()=>null,IconArrowRight=()=>null,CheckoutPauseNotice=()=>null,CancellationProtectionSummary=()=>null,CheckoutMembership=()=><span data-testid="fixture-membership-pitch"/>,CartThirdDayOffer=({item})=><span data-testid="fixture-duration-offer" data-listing={item.key}/>,BasketRecoveryConsent=()=>null,BasketVersionRecovery=()=>null,GuestBasketTransfer=()=>null;
    `;
    build.onLoad({filter:/.*/,namespace:'mock'},args=>({
      loader:'jsx',resolveDir:root,contents:args.path==='savedKits'
        ? `export const SaveShootKitButton=()=>null;`
        : args.path==='cart'
        ? `export const useCart=()=>window.fixtureCart;`
        : args.path==='@/components/account/AccountProvider'
          ? `export const useAccount=()=>window.fixtureAccount;`
          : args.path==='convex/react'
            ? convexMock
            : args.path==='drawer'
              ? drawerMock
              : `const node=(path='')=>new Proxy({}, {get:(_target,key)=>key===Symbol.toPrimitive?()=>path:key===Symbol.for('functionName')?path:typeof key==='symbol'?undefined:node(path?path+'.'+key:key)});export const api=node();`,
    }));
  }}]});
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles[0].text)}else res.end('<div id="root"></div><script src="/bundle.js"></script>')});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-date-editor-'));
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.DBC_CHROME_BIN||'/usr/bin/google-chrome' })).chrome;
  const chromeExited=new Promise(resolve=>{chrome.once('exit',resolve);chrome.once('error',resolve);});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');browser.on(message=>{if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text)});await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    async function until(expression){for(let attempt=0;attempt<150;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${expression}`)}
    await until(`!!document.querySelector('[data-cart-dates] button')`);
    await browser.evaluate(`document.querySelector('[data-cart-dates] button').click()`);
    await until(`!!document.querySelector('[data-cart-date-save]')&&!document.querySelector('[data-cart-date-save]').disabled`);
    assert.equal(await browser.evaluate(`document.querySelector('input[aria-label^="Return date"]').min`),'2030-11-08','The real date control permits returns only when the listing minimum can fit');
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2030-11-07');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]').disabled&&document.querySelector('[data-cart-dates] [aria-live]').textContent.includes('at least 3 rental days')`);
    assert.equal(await browser.evaluate('window.quoteArgs!==undefined'),false,'Typed dates below the minimum never trigger a quote');
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2031-11-07');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]').disabled&&document.querySelector('[data-cart-dates] [aria-live]').textContent.includes('6 Nov 2031')&&window.fitSubscriptions.at(-1)===false`);
    assert.equal(await browser.evaluate(`document.querySelector('input[aria-label^="Return date"]').max`),'2031-11-06','The native return control uses the same range limit as stock and checkout');
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,input.max);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]')?.disabled===false&&window.fitSubscriptions.at(-1)===true`);
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2030-11-09');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]')?.disabled===false`);
    await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);await until('window.saved===true');
    const result=await browser.evaluate(`({quote:window.quoteArgs,update:window.updateArgs})`);
    assert.equal(result.quote.items.length,2,'The actual editor sends the qualifying camera with the accessory');
    assert.equal(result.quote.items[1].end,Date.UTC(2030,10,9),'The proposed return date is included in the quote');
    assert.equal(result.quote.items[1].offerType,'accessory-offer');assert.equal(result.quote.customerEmail,'member@example.invalid');assert.equal(result.quote.token,'token');assert.equal(result.quote.selectedMembership.tier,'studio');assert.equal(result.quote.promoCode,'FIRST');
    assert.equal(result.update[3],28);assert.equal(result.update[7].preserveMembership,true);assert(result.update[7].expectedBasket&&result.update[7].expectedPricing);
    await browser.evaluate(`window.saved=false;window.deferQuote=true;document.querySelector('[data-cart-dates] button').click()`);await until(`!!document.querySelector('[data-cart-date-save]')`);await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);await until('!!window.finishQuote');await browser.evaluate(`window.fixtureCart.promo='SECOND';window.finishQuote()`);await until(`document.querySelector('[role=alert]')?.textContent.includes('pricing options changed')`);assert.equal(await browser.evaluate('window.saved'),false,'A response for the prior promo cannot be applied');
    for (const route of ['/', '/drawer']) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}${route}`});
      const editor='[data-cart-dates="accessory"]';
      const select=selector=>`document.querySelector(${JSON.stringify(editor+' '+selector)})`;
      await until(`location.pathname===${JSON.stringify(route)}&&!!${select('button')}`);
      await browser.evaluate(`(() => {
        const original = window.setTimeout.bind(window);
        window.setTimeout = (callback, delay, ...args) => original(callback, delay === 20000 ? 150 : delay, ...args);
        window.setFit(undefined);
        ${select('button')}.click();
      })()`);
      await until(`${select('p[aria-live]')}?.textContent.includes('Couldn’t confirm stock')`);
      assert.equal(await browser.evaluate(`${select('[data-cart-date-save]')}.disabled`),true,'Stalled lookup stays blocked and offers recovery');
      await browser.evaluate(`${select('p[aria-live] button')}.click();window.setFit({lines:[{ok:true},{ok:true}]})`);
      await until(`${select('[data-cart-date-save]')}?.disabled===false`);
      await browser.evaluate(`window.deferFinalRead=true;${select('[data-cart-date-save]')}.click()`);
      await until(`!!window.finishFinalRead&&${select('[role=alert]')}?.textContent.includes('Couldn’t confirm stock')`);
      await browser.evaluate('window.deferFinalRead=false;window.finishFinalRead()');
      await wait(100);
      assert.equal(await browser.evaluate('window.quoteArgs!==undefined||window.saved===true'),false,'A timed-out stock read cannot quote or save after it returns');
      await browser.evaluate(`window.deferQuote=true;${select('[data-cart-date-save]')}.click()`);
      await until(`!!window.finishQuote&&${select('[role=alert]')}?.textContent.includes('Couldn’t check the updated rental price')`);
      await browser.evaluate('window.deferQuote=false;window.finishQuote()');
      await wait(100);
      assert.equal(await browser.evaluate('window.saved===true'),false,'A timed-out price check never saves dates after it returns');
      await browser.evaluate('window.quoteArgs=undefined;window.stockReadCalls=0');
      await browser.evaluate(`${select('button')}.click()`);
      await browser.evaluate(`window.setFit(new Error('Availability function unavailable'));${select('button')}.click()`);
      await until(`${select('[data-cart-date-save]')}?.disabled&&${select('p[aria-live]')}?.textContent.includes('Couldn’t confirm stock')`);
      const subscriptionCount=await browser.evaluate('window.fitSubscriptions.length');
      await browser.evaluate(`[...${select('p[aria-live]')}.querySelectorAll('button')].find(button=>button.textContent==='Retry').click()`);
      await until(`window.fitSubscriptions.length===${subscriptionCount+2}`);
      assert.deepEqual(await browser.evaluate('window.fitSubscriptions.slice(-2)'),[false,true]);
      assert.equal(await browser.evaluate('window.refreshCalls??0'),0,'Retry reconnects a broken query before asking for a stock refresh');
      assert.equal(await browser.evaluate(`${select('[data-cart-date-save]')}.disabled`),true,'Failed lookup cannot unlock date saving');
      await browser.evaluate('window.setFit({lines:[{ok:true},{ok:true}]});window.finalFit={lines:[{ok:true},{ok:false,available:0}]}');
      await until(`${select('[data-cart-date-save]')}?.disabled===false`);
      await browser.evaluate(`${select('[data-cart-date-save]')}.click()`);
      await until(`${select('[role=alert]')}?.textContent.includes("isn't available")`);
      assert.equal(await browser.evaluate('window.stockReadCalls'),1,'Saving performs a new authoritative stock read');
      assert.equal(await browser.evaluate('window.quoteArgs!==undefined'),false,'Failed final stock read prevents quoting and saving');
      await browser.evaluate(`window.finalReadFailed=true;${select('[data-cart-date-save]')}.click()`);
      await until(`${select('[role=alert]')}?.textContent.includes('Couldn’t confirm stock')`);
      assert.equal(await browser.evaluate('window.quoteArgs!==undefined'),false,'A transport failure also prevents quoting and saving');
      await browser.evaluate('window.fixtureQuoteEnabled=false;window.render()');
      await until(`window.fitSubscriptions.at(-1)===false&&${select('[data-cart-date-save]')}?.disabled&&${select('p[aria-live]')}?.textContent.includes('Checkout is paused')`);
      assert.equal(await browser.evaluate(`!!${select('p[aria-live] button')}`),false,'Paused checkout cannot retry stock or save dates');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/drawer?duplicate`});
    const firstDateEditor = `document.querySelector('[data-cart-dates="camera"] button')`;
    const secondDateEditor = `document.querySelector('[data-cart-dates="camera-copy"] button')`;
    await until(`!!${secondDateEditor}`);
    await browser.evaluate(`${firstDateEditor}.click()`);
    await until(`${firstDateEditor}.getAttribute('aria-expanded')==='true'`);
    await browser.evaluate(`document.querySelector('button[aria-label="Remove"]').click()`);
    await until(`!${firstDateEditor} && !!${secondDateEditor}`);
    assert.equal(await browser.evaluate(`${secondDateEditor}.getAttribute('aria-expanded')`),'false','Removing one copy never moves its open date editor to another copy');
    for (const reason of ['marketing', 'retired']) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/drawer?${reason}`});
      await until(`!!document.querySelector('[data-testid="basket-listing-unavailable"]')`);
      const drawer = await browser.evaluate(`(() => {
        const panel = document.querySelector('aside');
        const status = panel.querySelector('[data-testid="basket-listing-unavailable"]');
        const row = status.closest('.glass');
        return {text: row.innerText, statuses: panel.querySelectorAll('[data-testid="basket-listing-unavailable"]').length, duration: !!row.querySelector('[data-testid="fixture-duration-offer"]'), dates: !!row.querySelector('[data-cart-dates]'), otherDates: !!panel.querySelector('[data-cart-dates="accessory"]'), receipt: panel.innerText, membershipPitch: !!panel.querySelector('[data-testid="fixture-membership-pitch"]'), remove: !!row.querySelector('[aria-label="Remove"]'), review: panel.querySelector('a[href="/cart"]')?.textContent};
      })()`);
      assert.match(drawer.text, /FX3[\s\S]*Can’t be included in this booking/);
      assert.doesNotMatch(drawer.text, /marketing|display only/i);
      assert.equal(drawer.statuses, 1, 'Only the unavailable row has an availability label');
      assert.equal(drawer.duration, false, 'The unavailable listing does not offer a duration change');
      assert.equal(drawer.dates, false, 'The unavailable listing does not offer date changes');
      assert.equal(drawer.otherDates, false, 'A mixed unavailable basket cannot offer edits that require a full-basket quote');
      assert.match(drawer.receipt, /Replace or remove unavailable gear to see your total/);
      assert.doesNotMatch(drawer.receipt, /£|credit applied|Rental discount|Same-day booking fee|Same-day charge/i, 'A mixed unavailable basket hides stale amounts and adjustments');
      assert.equal(drawer.membershipPitch, false, 'The drawer does not upsell a subscription before the renter resolves unavailable stock');
      assert.equal(drawer.remove, true, 'The customer can remove the unavailable listing');
      assert.match(drawer.review, /See available alternatives/);
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/repair`});
    async function changePickupDate(key,date) {
      const row=`[data-cart-dates="${key}"]`;
      await until(`!!document.querySelector('${row} button')`);
      await browser.evaluate(`document.querySelector('${row} button').click()`);
      await browser.evaluate(`(()=>{
        const input=document.querySelector('${row} input[aria-label^="Pickup date"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(date)});
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      await until(`document.querySelector('${row} [data-cart-date-save]')?.disabled===false`);
      return row;
    }
    const first=await changePickupDate('accessory','2031-02-01');
    assert.match(await browser.evaluate(`document.querySelector('${first} [role=status]')?.textContent`),/update the other expired rentals/i);
    await browser.evaluate(`document.querySelector('${first} [data-cart-date-save]').click()`);
    await until(`window.fixtureCart.items[1].start==='2031-02-01'`);
    const partial=await browser.evaluate(`({quote:window.quoteArgs,stock:window.stockReadArgs,update:window.updateArgs,items:window.fixtureCart.items})`);
    assert.deepEqual(partial.quote.items.map(i=>i.listingId),['accessory'],'The other expired row cannot block saving this one');
    assert.deepEqual(partial.stock.items.map(i=>i.listingId),['accessory'],'Availability excludes the expired row from the proposed kit');
    assert.equal(partial.quote.items[0].offerType,undefined,'Partial repair requests a base price without validating a basket-only offer');
    assert.equal(partial.quote.selectedMembership,undefined);
    assert.equal(partial.quote.promoCode,undefined);
    assert.match(partial.update[6],/update the remaining expired rentals/i);
    assert.equal(partial.items[0].start,'2020-03-01','The other item is retained unchanged');
    assert.equal(partial.items[1].offerType,'accessory-offer','The stored offer stays attached for the full basket');
    assert.equal(partial.items[1].pickupTime,undefined,'New dates require a new pickup time');
    const second=await changePickupDate('camera','2031-02-01');
    await browser.evaluate(`document.querySelector('${second} [data-cart-date-save]').click()`);
    await until(`window.fixtureCart.items[0].start==='2031-02-01'`);
    const complete=await browser.evaluate(`({quote:window.quoteArgs,stock:window.stockReadArgs,noticeIsDefault:window.updateArgs[6]===undefined})`);
    assert.deepEqual(complete.quote.items.map(i=>i.listingId),['camera','accessory'],'The last repair restores the complete quote');
    assert.deepEqual(complete.stock.items.map(i=>i.listingId),['camera','accessory']);
    assert.equal(complete.quote.items[1].offerType,'accessory-offer');
    assert.equal(complete.quote.selectedMembership.tier,'studio');
    assert.equal(complete.quote.promoCode,'FIRST');
    assert.equal(complete.noticeIsDefault,true,'The full basket used normal date-save confirmation');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/repair-clocks`});
    const legacyRow='[data-cart-dates="accessory"]';
    await until(`!!document.querySelector('${legacyRow} button')`);
    await browser.evaluate(`document.querySelector('${legacyRow} button').click()`);
    await until(`document.querySelector('${legacyRow} [data-cart-date-save]')?.disabled===false`);
    assert.match(await browser.evaluate(`document.querySelector('${legacyRow} [role=status]')?.textContent`),/review the other saved rental times/i);
    await browser.evaluate(`document.querySelector('${legacyRow} [data-cart-date-save]').click()`);
    await until(`window.saved===true&&window.fixtureCart.items[1].returnTime===undefined`);
    const clocks=await browser.evaluate(`({quote:window.quoteArgs,stock:window.stockReadArgs,items:window.fixtureCart.items})`);
    assert.equal(clocks.quote.items[0].pickupTime,'17:00');
    assert.equal(clocks.quote.items[0].returnTime,undefined,'An inverted sibling time does not poison the date preview');
    assert.equal(clocks.stock.items[0].returnTime,undefined,'The stock check gets a valid sibling preview');
    assert.equal(clocks.items[0].returnTime,'11:00','Saving the selected item does not modify sibling times');
    assert.equal(clocks.items[1].pickupTime,'10:00','The selected row keeps valid times when dates are unchanged');
    console.log('PASS actual CartItemDates and drawer browser: stock and pricing races, two expired rows repaired, invalid legacy clocks handled.');
  } finally {browser?.close();if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();await chromeExited;server.close();server.closeAllConnections();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1});
