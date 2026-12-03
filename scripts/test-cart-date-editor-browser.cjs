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
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{CartItemDates}from'./src/components/cart/CartItemDates';window.fixtureAccount={me:{_id:'member',email:'member@example.invalid'},token:'token',loading:false};window.fixtureCart={checkoutScope:'account:member',membership:{tier:'studio',intro:'none',termsAccepted:true},promo:'FIRST',items:[{key:'camera',listingId:'camera',title:'FX3',start:'2030-11-06',end:'2030-11-08',total:300,deposit:0},{key:'accessory',listingId:'accessory',title:'FX3 cage',start:'2030-11-06',end:'2030-11-08',total:30,deposit:0,offerType:'accessory-offer'}]};window.fixtureCart.updateDatesAsync=async(...args)=>{window.updateArgs=args;const{checkoutPaymentFingerprint}=await import('./src/lib/checkoutResume');const o=args[7];if(checkoutPaymentFingerprint(window.fixtureCart.items,window.fixtureCart.membership,window.fixtureCart.promo,window.fixtureCart.checkoutScope)!==o.expectedPricing)throw Error('Your pricing options changed. Check the dates again.');window.saved=true};window.render=()=>createRoot(document.getElementById('root')).render(<CartItemDates item={window.fixtureCart.items[1]}/>);window.render();`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/components\/cart\/CheckoutStatus|\.\/CheckoutStatus)$/},args=>({path:args.path,namespace:'mock'}));
    build.onResolve({filter:/^\.\/CartProvider$/},args=>args.importer.endsWith('/CartItemDates.tsx')?{path:'cart',namespace:'mock'}:null);
    build.onLoad({filter:/.*/,namespace:'mock'},args=>({loader:'js',contents:args.path==='cart'?`export const useCart=()=>window.fixtureCart;`:args.path==='@/components/account/AccountProvider'?`export const useAccount=()=>window.fixtureAccount;`:args.path==='@/components/cart/CheckoutStatus'||args.path==='CheckoutStatus'||args.path==='./CheckoutStatus'?`export const useCheckoutStatus=()=>({enabled:window.fixtureCheckoutEnabled!==false});`:args.path==='convex/react'?`export const useQuery=()=>({lines:[{ok:true},{ok:true}]});export const useConvex=()=>({query:async()=>({lines:[{ok:true},{ok:true}]})});export const useAction=ref=>async args=>{if(String(ref)==='checkout.priceQuote'){window.quoteArgs=args;if(window.deferQuote)await new Promise(resolve=>window.finishQuote=resolve);return {items:args.items.map((line,index)=>({...line,total:index===1?28:300}))}};return{checkedAt:Date.now()}};`:`const node=(path='')=>new Proxy({}, {get:(_target,key)=>key===Symbol.toPrimitive?()=>path:node(path?path+'.'+key:key)});export const api=node();`}));
  }}]});
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles[0].text)}else res.end('<div id="root"></div><script src="/bundle.js"></script>')});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-date-editor-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    async function until(expression){for(let attempt=0;attempt<150;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${expression}`)}
    await until(`!!document.querySelector('[data-cart-dates] button')`);
    await browser.evaluate(`document.querySelector('[data-cart-dates] button').click()`);
    await until(`!!document.querySelector('[data-cart-date-save]')&&!document.querySelector('[data-cart-date-save]').disabled`);
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label^="Return date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2030-11-09');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);await until('window.saved===true');
    const result=await browser.evaluate(`({quote:window.quoteArgs,update:window.updateArgs})`);
    assert.equal(result.quote.items.length,2,'The actual editor sends the qualifying camera with the accessory');
    assert.equal(result.quote.items[1].end,Date.UTC(2030,10,9),'The proposed return date is included in the quote');
    assert.equal(result.quote.items[1].offerType,'accessory-offer');assert.equal(result.quote.customerEmail,'member@example.invalid');assert.equal(result.quote.token,'token');assert.equal(result.quote.selectedMembership.tier,'studio');assert.equal(result.quote.promoCode,'FIRST');
    assert.equal(result.update[3],28);assert.equal(result.update[7].preserveMembership,true);assert(result.update[7].expectedBasket&&result.update[7].expectedPricing);
    await browser.evaluate(`window.saved=false;window.deferQuote=true;document.querySelector('[data-cart-dates] button').click()`);await until(`!!document.querySelector('[data-cart-date-save]')`);await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);await until('!!window.finishQuote');await browser.evaluate(`window.fixtureCart.promo='SECOND';window.finishQuote()`);await until(`document.querySelector('[role=alert]')?.textContent.includes('pricing options changed')`);assert.equal(await browser.evaluate('window.saved'),false,'A response for the prior promo cannot be applied');
    console.log('PASS actual CartItemDates browser: complete accessory basket, authenticated membership, promo and stale pricing response.');
  } finally {browser?.close();if(chrome.exitCode===null){chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve));}server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1});
