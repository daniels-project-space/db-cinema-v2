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
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{NextAvailableRentalOptions}from'./src/components/checkout/NextAvailableRentalOptions';createRoot(document.getElementById('root')).render(<NextAvailableRentalOptions lineIndices={[0]}/>);`;
  const mocks = {
    'convex/react': `export const useQuery=()=>window.results;export const useConvex=()=>({query:async()=>window.results});export const useAction=()=>async args=>{window.quoteArgs=args;return {items:[{total:75},{total:20}]}};`,
    '@cvx/_generated/api': `export const api={availability:{nextAvailableForCart:'next'},checkout:{priceQuote:'quote'}};`,
    '@/lib/dates': `export const dayMs=value=>Date.parse(value+'T00:00:00Z');export const rentalDayMs=value=>Date.parse(value.slice(0,10)+'T00:00:00Z');`,
    '@/components/SmartImage': `import React from'react';export const SmartImage=()=>React.createElement('span');`,
    '@/components/cart/CartProvider': `export const useCart=()=>({items:window.cart,checkoutScope:'account:member',membership:{tier:'pro',intro:'paid'},promo:'SAVE',updateDatesAsync:async (...args)=>{window.shiftArgs=args}});`,
    '@/components/account/AccountProvider': `export const useAccount=()=>({loading:false,token:'token',me:{email:'member@example.test'}});`,
    '@/lib/checkoutResume': `export const checkoutPaymentFingerprint=()=> 'pricing-fingerprint';`,
  };
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:root,contents:mocks[args.path]}));}}]});
  const suggestion = {start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),pickupTime:'10:00',returnTime:'10:30'};
  const server = http.createServer((request,response)=>{
    if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text);}
    const result = request.url === '/stale' ? {lineIndex:0,currentlyAvailable:false,suggestion:null,searchedDays:7,stockStatus:'refresh_required'} : request.url === '/unconfirmed' ? {lineIndex:0,currentlyAvailable:false,suggestion:null,searchedDays:7,stockStatus:'listing_unconfirmed'} : {lineIndex:0,currentlyAvailable:false,suggestion,searchedDays:7};
    response.setHeader('content-type','text/html');response.end(`<!doctype html><div id="root"></div><script>window.cart=[{key:'camera',listingId:'listing-camera',title:'Camera',start:'2030-11-04',end:'2030-11-05',pickupTime:'09:00',returnTime:'09:00',total:50,deposit:0},{key:'lens',listingId:'listing-lens',title:'Lens',start:'2030-11-04',end:'2030-11-05',pickupTime:'09:00',returnTime:'09:00',total:20,deposit:0}];window.results=[${JSON.stringify(result)}]</script><script src="/bundle.js"></script>`);
  });
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-next-quote-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break;}catch{await wait(100);}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    await browser.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.shiftArgs');attempt++)await wait(50);
    const actual=await browser.evaluate('({quote:window.quoteArgs,shift:window.shiftArgs})');
    assert.deepEqual({start:actual.quote.items[0].start,end:actual.quote.items[0].end,pickupTime:actual.quote.items[0].pickupTime,returnTime:actual.quote.items[0].returnTime},suggestion,'repricing uses the exact suggested pickup and return times');
    assert.equal(actual.quote.items.length,2,'the full basket is priced');
    assert.equal(actual.quote.customerEmail,'member@example.test');assert.equal(actual.quote.token,'token');assert.equal(actual.quote.promoCode,'SAVE');assert.equal(actual.quote.selectedMembership.tier,'pro');
    assert.equal(actual.shift[3],75,'only the freshly quoted amount is applied');
    assert.equal(actual.shift[4],'10:00');assert.equal(actual.shift[5],'10:30');
    assert.equal(actual.shift[7].expectedPricing,'pricing-fingerprint');assert.equal(actual.shift[7].preserveMembership,true);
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
    console.log('PASS next available checkout option rechecks stock and quotes the exact suggested rental window');
  } finally {if(browser)browser.close();const closed=new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));chrome.kill();await closed;server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1;});
