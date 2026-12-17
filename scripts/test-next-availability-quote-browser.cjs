const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const root = path.resolve(__dirname, '..');
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{NextAvailableRentalOptions}from'./src/components/checkout/NextAvailableRentalOptions';function Fixture(){const[enabled,setEnabled]=useState(location.pathname!=='/paused');window.setCheckoutEnabled=setEnabled;return <NextAvailableRentalOptions lineIndices={[0]} quoteEnabled={enabled}/>};createRoot(document.getElementById('root')).render(<Fixture/>);`;
  const mocks = {
    'convex/react': `export const useQuery=()=>{if(window.stockFails)throw Error('Internal next availability error');return window.results};export const useQueries=requests=>{if(requests.next){window.alternativeRequests=(window.alternativeRequests??0)+1;return{next:location.pathname==='/stalled-read'&&!requests.next.args.readAttempt?undefined:window.stockFails?Error('Internal next availability error'):requests.next.args.readAttempt&&window.currentResults?window.currentResults:window.results}}return {}};export const useConvex=()=>({query:async (ref,args)=>{if(ref!=='fit')return window.currentResults??window.results;window.finalStockArgs=args;return{lines:window.finalFit??[{ok:true},{ok:true}]}}});export const useAction=()=>async args=>{window.quoteArgs=args;if(location.pathname==='/pause-during-quote'||location.pathname==='/stalled-quote'&&!window.finishPriceQuote)await new Promise(resolve=>window.finishPriceQuote=resolve);if(location.pathname==='/stock-lost')window.finalFit=[{ok:false,available:0},{ok:true,available:1}];const items=args.items.map((item,index)=>({...item,total:index===0?75:20}));if(location.pathname==='/reordered')items.reverse();return {items}};`,
    '@cvx/_generated/api': `export const api={availability:{nextAvailableForCart:'next',forCartLines:'fit'},checkout:{priceQuote:'quote'}};`,
    '@/lib/dates': `export const dayMs=value=>Date.parse(value+'T00:00:00Z');export const rentalDayMs=value=>Date.parse(value.slice(0,10)+'T00:00:00Z');`,
    '@/components/SmartImage': `import React from'react';export const SmartImage=()=>React.createElement('span');`,
    '@/components/cart/CartProvider': `export const useCart=()=>({items:window.cart,checkoutScope:'account:member',membership:{tier:'pro',intro:'paid'},promo:'SAVE',updateDatesAsync:async (...args)=>{if(location.pathname==='/pause-during-commit'||location.pathname==='/stalled-commit')await new Promise(resolve=>window.finishBasketCommit=resolve);if(args[7].isCurrent&&!args[7].isCurrent())throw Error('Stale basket operation');if(location.pathname==='/stalled-commit-after-dispatch')await new Promise(resolve=>window.finishBasketCommit=resolve);window.shiftArgs=args}});`,
    '@/components/account/AccountProvider': `export const useAccount=()=>({loading:false,token:'token',me:{email:'member@example.test'}});`,
    '@/lib/checkoutResume': `export const checkoutPaymentFingerprint=()=> 'pricing-fingerprint';`,
  };
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:root,contents:mocks[args.path]}));}}]});
  const suggestion = {start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),pickupTime:'10:00',returnTime:'10:30'};
  const server = http.createServer((request,response)=>{
    if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text);}
    const result = request.url === '/stale' ? {lineIndex:0,currentlyAvailable:false,suggestion:null,searchedDays:7,stockStatus:'refresh_required'} : request.url === '/unconfirmed' ? {lineIndex:0,currentlyAvailable:false,suggestion:null,searchedDays:7,stockStatus:'listing_unconfirmed'} : {lineIndex:0,currentlyAvailable:false,suggestion,searchedDays:7};
    response.setHeader('content-type','text/html');response.end(`<!doctype html><div id="root"></div><script>window.cart=[{key:'camera',listingId:'listing-camera',title:'Camera',start:'2030-11-04',end:'2030-11-05',pickupTime:'09:00',returnTime:'09:00',total:50,deposit:0},{key:'lens',listingId:'listing-lens',title:'Lens',start:'2030-11-04',end:'2030-11-05',pickupTime:'09:00',returnTime:'09:00',total:20,deposit:0}];window.stockFails=${JSON.stringify(request.url==='/error')};window.results=[${JSON.stringify(result)}]</script><script src="/bundle.js"></script>`);
  });
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-next-quote-'));
  const chrome=spawn(process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break;}catch{await wait(100);}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.shiftArgs');attempt++)await wait(50);
    const actual=await browser.evaluate('({quote:window.quoteArgs,shift:window.shiftArgs,stock:window.finalStockArgs})');
    assert.deepEqual({start:actual.quote.items[0].start,end:actual.quote.items[0].end,pickupTime:actual.quote.items[0].pickupTime,returnTime:actual.quote.items[0].returnTime},suggestion,'repricing uses the exact suggested pickup and return times');
    assert.equal(actual.quote.items.length,2,'the full basket is priced');
    assert.deepEqual(actual.stock.items.map(({listingId,start,end,pickupTime,returnTime})=>({listingId,start,end,pickupTime,returnTime})),actual.quote.items.map(({listingId,start,end,pickupTime,returnTime})=>({listingId,start,end,pickupTime,returnTime})),'Final stock recheck uses the exact quoted dates and retains sibling demand');
    assert.equal(actual.quote.customerEmail,'member@example.test');assert.equal(actual.quote.token,'token');assert.equal(actual.quote.promoCode,'SAVE');assert.equal(actual.quote.selectedMembership.tier,'pro');
    assert.equal(actual.shift[3],75,'only the freshly quoted amount is applied');
    assert.equal(actual.shift[4],'10:00');assert.equal(actual.shift[5],'10:30');
    assert.equal(actual.shift[7].expectedPricing,'pricing-fingerprint');assert.equal(actual.shift[7].preserveMembership,true);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate(`(() => {
      window.currentResults=[{...window.results[0],suggestion:{...window.results[0].suggestion,pickupTime:'11:00'}}];
      document.querySelector('button').click();
    })()`);
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[role=alert]")');attempt++)await wait(50);
    assert.match(await browser.evaluate('document.body.innerText'),/Availability changed/);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs||window.quoteArgs)'),false,'A changed suggestion cannot reprice or update the basket until the renter has reviewed it');
    assert.match(await browser.evaluate('document.body.innerText'),/Next available pickup:.*11:00/,'The refreshed proposal replaces the stale pickup time');
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.shiftArgs)');attempt++)await wait(50);
    assert.equal(await browser.evaluate('window.shiftArgs?.[4]'),'11:00','The new time can be accepted after review');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/reordered`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.shiftArgs||document.querySelector("[role=alert]"))');attempt++)await wait(50);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs)'),false,'A quote for another line cannot change the dates or charge for the selected item');
    assert.match(await browser.evaluate('document.body.innerText'),/updated price does not match your basket/,'The rental remains intact with a clear recovery message');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stock-lost`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.shiftArgs||document.querySelector("[role=alert]"))');attempt++)await wait(50);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs)'),false,'If stock disappears while the quote runs, do not move the rental');
    assert.match(await browser.evaluate('document.body.innerText'),/That time is no longer available/,'Renter can retry without losing the original dates');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/paused`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.setCheckoutEnabled)');attempt++)await wait(50);
    assert.equal(await browser.evaluate('window.alternativeRequests??0'),0,'Paused checkout must not ask for unusable alternative times');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/pause-during-quote`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.finishPriceQuote)');attempt++)await wait(50);
    await browser.evaluate('window.setCheckoutEnabled(false)');
    for(let attempt=0;attempt<100&&!await browser.evaluate('!document.querySelector("button")||document.querySelector("button").disabled');attempt++)await wait(50);
    await browser.evaluate('window.finishPriceQuote()');
    await wait(100);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs||window.finalStockArgs)'),false,'Pausing during pricing stops a queued time change before its final stock request and basket write');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/pause-during-commit`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.finishBasketCommit)');attempt++)await wait(50);
    assert(await browser.evaluate('Boolean(window.finishBasketCommit)'),'The alternative time reaches the simulated basket commit queue');
    await browser.evaluate('window.setCheckoutEnabled(false)');
    for(let attempt=0;attempt<100&&!await browser.evaluate('!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('window.finishBasketCommit()');
    await wait(100);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs)'),false,'Pausing after the final stock check still prevents the queued commit');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stale`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('document.body?.textContent.includes("Availability is updating")');attempt++)await wait(50);
    const staleText=await browser.evaluate('document.body.textContent');
    assert.match(staleText,/Availability is updating/,'stale stock is not presented as a completed search');
    assert.doesNotMatch(staleText,/No matching pickup time/);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/unconfirmed`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('document.body?.textContent.includes("Online availability cannot be confirmed")');attempt++)await wait(50);
    const unconfirmedText=await browser.evaluate('document.body.textContent');
    assert.match(unconfirmedText,/Online availability cannot be confirmed/);
    assert.doesNotMatch(unconfirmedText,/No matching pickup time/);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/error`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[data-testid=next-availability-retry]")');attempt++)await wait(50);
    assert(await browser.evaluate('!!document.querySelector("[data-testid=next-availability-retry]")&&document.body.innerText.includes("Camera")'),'Checkout shows the affected rental and retry when the live stock lookup fails');
    assert.doesNotMatch(await browser.evaluate('document.body.innerText'),/Internal next availability error/);
    await browser.evaluate('window.stockFails=false;document.querySelector("[data-testid=next-availability-retry]").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('document.body.innerText.includes("Next available pickup")');attempt++)await wait(50);
    assert.match(await browser.evaluate('document.body.innerText'),/Next available pickup/,'Retry restores the original rental recovery option');
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.pathname.startsWith('/stalled-')){const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===20000||ms===45000?250:ms,...args);}`});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stalled-read`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[data-testid=next-availability-retry]")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("[data-testid=next-availability-retry]").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('document.body.innerText.includes("Next available pickup")');attempt++)await wait(50);
    assert.match(await browser.evaluate('document.body.innerText'),/Next available pickup/,'Silent read can be retried with a fresh query identity');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stalled-quote`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(document.querySelector("[role=alert]"))');attempt++)await wait(50);
    assert.match(await browser.evaluate('document.body.innerText'),/Couldn’t price the new rental time/);
    await browser.evaluate('window.finishPriceQuote()');
    await wait(100);
    assert.equal(await browser.evaluate('Boolean(window.shiftArgs||window.finalStockArgs)'), false, 'A late quote stays out of the original basket');
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.shiftArgs)');attempt++)await wait(50);
    assert(await browser.evaluate('Boolean(window.shiftArgs)'), 'A fresh quote can move the affected basket line');
    for (const dispatched of [false,true]) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stalled-commit${dispatched?'-after-dispatch':''}`});
      for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
      await browser.evaluate('document.querySelector("button").click()');
      for(let attempt=0;attempt<100&&!await browser.evaluate('Boolean(window.finishBasketCommit)&&document.querySelector("button")?.textContent.includes("Checking basket")');attempt++)await wait(30);
      assert(await browser.evaluate('document.querySelector("button").disabled&&document.body.innerText.includes("Still checking")'),'While the commit outcome is unknown, the original change stays in progress');
      await browser.evaluate('window.finishBasketCommit()');
      for(let attempt=0;attempt<100&&await browser.evaluate('document.querySelector("button").disabled');attempt++)await wait(30);
      assert.equal(await browser.evaluate('Boolean(window.shiftArgs)'),dispatched,'Only an already dispatched change can finish after the wait deadline');
      assert.equal(await browser.evaluate('Boolean(document.querySelector("[role=alert]"))'),!dispatched);
    }
    console.log('PASS next available checkout option rechecks stock and quotes the exact suggested rental window');
  } finally {if(browser)browser.close();const closed=new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));chrome.kill();await closed;server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1;});
