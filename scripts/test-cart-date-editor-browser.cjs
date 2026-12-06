const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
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
    window.fixtureCart.updateDatesAsync=async(...args)=>{
      window.updateArgs=args;
      const {checkoutPaymentFingerprint}=await import('./src/lib/checkoutResume');
      const options=args[7];
      if(checkoutPaymentFingerprint(window.fixtureCart.items,window.fixtureCart.membership,window.fixtureCart.promo,window.fixtureCart.checkoutScope)!==options.expectedPricing)throw Error('Your pricing options changed. Check the dates again.');
      window.saved=true;
    };
    window.fixtureQuoteEnabled=true;
    const root=createRoot(document.getElementById('root'));
    window.render=()=>root.render(location.pathname==='/drawer'?<CartDrawer/>:<CartItemDates item={window.fixtureCart.items[1]} quoteEnabled={window.fixtureQuoteEnabled}/>);
    window.render();
  `;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider)$/},args=>({path:args.path,namespace:'mock'}));
    build.onResolve({filter:/^\.\/CartProvider$/},args=>/\/(CartItemDates|CartDrawer)\.tsx$/.test(args.importer)?{path:'cart',namespace:'mock'}:null);
    build.onResolve({filter:/^(next\/link|@\/components\/(SmartImage|icons)|\.\.?\/(CheckoutStatus|CheckoutMembership|useBasketPrice|useAsyncCartAction|CartThirdDayOffer|BasketRecoveryConsent|BasketVersionRecovery|GuestBasketTransfer))$/},args=>args.importer.endsWith('/CartDrawer.tsx')?{path:'drawer',namespace:'mock'}:null);
    const convexMock = `
      import {useEffect,useRef,useSyncExternalStore} from 'react';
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
        if(previous.current?.key===current&&previous.current.requests!==requests)throw Error('Date stock query changed identity without changing arguments');
        previous.current={key:current,requests};
        const active=!!requests.fit;
        useEffect(()=>{window.fitSubscriptions.push(active)},[active]);
        return active?{fit}:{};
      }
      export const useConvex=()=>({query:async()=>{
        window.stockReadCalls=(window.stockReadCalls??0)+1;
        if(window.finalReadFailed)throw Error('Missing stock query');
        return window.finalFit??available;
      }});
      export const useAction=ref=>async args=>{
        if(String(ref)==='checkout.priceQuote'){
          window.quoteArgs=args;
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
      export const useBasketPrice=()=>({quote:null,recommendations:[],error:null,loading:false});
      export const useAsyncCartAction=()=>({run:()=>{},pending:false,error:null});
      export const SmartImage=()=>null,IconX=()=>null,IconArrowRight=()=>null,CheckoutPauseNotice=()=>null,CancellationProtectionSummary=()=>null,CheckoutMembership=()=>null,CartThirdDayOffer=()=>null,BasketRecoveryConsent=()=>null,BasketVersionRecovery=()=>null,GuestBasketTransfer=()=>null;
    `;
    build.onLoad({filter:/.*/,namespace:'mock'},args=>({
      loader:'jsx',resolveDir:root,contents:args.path==='cart'
        ? `export const useCart=()=>window.fixtureCart;`
        : args.path==='@/components/account/AccountProvider'
          ? `export const useAccount=()=>window.fixtureAccount;`
          : args.path==='convex/react'
            ? convexMock
            : args.path==='drawer'
              ? drawerMock
              : `const node=(path='')=>new Proxy({}, {get:(_target,key)=>key===Symbol.toPrimitive?()=>path:node(path?path+'.'+key:key)});export const api=node();`,
    }));
  }}]});
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles[0].text)}else res.end('<div id="root"></div><script src="/bundle.js"></script>')});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-date-editor-'));
  const chrome=spawn(process.env.DBC_CHROME_BIN||'/usr/bin/google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  const chromeExited=new Promise(resolve=>{chrome.once('exit',resolve);chrome.once('error',resolve);});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    async function until(expression){for(let attempt=0;attempt<150;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${expression}`)}
    await until(`!!document.querySelector('[data-cart-dates] button')`);
    await browser.evaluate(`document.querySelector('[data-cart-dates] button').click()`);
    await until(`!!document.querySelector('[data-cart-date-save]')&&!document.querySelector('[data-cart-date-save]').disabled`);
    assert.equal(await browser.evaluate(`document.querySelector('input[aria-label^="Return date"]').min`),'2030-11-08','The real date control permits returns only when the listing minimum can fit');
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2030-11-07');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]').disabled&&document.querySelector('[data-cart-dates] [aria-live]').textContent.includes('at least 3 rental days')`);
    assert.equal(await browser.evaluate('window.quoteArgs!==undefined'),false,'Typed dates below the minimum never trigger a quote');
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2030-11-09');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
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
    console.log('PASS actual CartItemDates and drawer browser: recovery, paused stock calls, final availability, full basket and stale pricing.');
  } finally {browser?.close();if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();await chromeExited;server.close();server.closeAllConnections();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1});
