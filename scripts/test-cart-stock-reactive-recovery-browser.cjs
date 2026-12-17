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
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{useCartStockCheck}from'./src/components/cart/useCartStockCheck';import{CartStockNotice}from'./src/components/cart/CartStockNotice';import{CheckoutMembership}from'./src/components/CheckoutMembership';function App(){const[date,setDate]=useState('2030-01-01');const[repeat,setRepeat]=useState(false);const[selected,setSelected]=useState(null);const line={listingId:'item',start:date,end:date,pickupTime:'09:00',returnTime:'17:00'};const stock=useCartStockCheck(repeat?[line,{...line,start:'2030-01-03',end:'2030-01-03'}]:[line]);window.stock=stock;window.changeDate=setDate;window.repeatListing=()=>setRepeat(true);return <div data-ready={stock.ready} data-value={String(stock.lineAvailability?.[0]?.ok)}>{date}<CartStockNotice ready={stock.ready} checking={stock.checking} error={stock.error} onRetry={()=>void stock.recheck()}/><CheckoutMembership suggestions={[{tier:'plus',name:'Plus',intro:'none',membershipCreditApplied:0,membershipSignupOfferSaving:0,monthlyFee:19,monthlyCredit:19,rentalSaving:30,deliverySaving:0,initialFee:19,netSaving:11,depositWaived:false}]} selected={selected} onChange={setSelected}/><button data-testid='stock-gated-checkout' disabled={!stock.ready||stock.lineAvailability?.[0]?.ok!==true}>Continue</button></div>}createRoot(document.getElementById('root')).render(<App/>);`;
  const result = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^@\/lib\/membership$/},()=>({path:path.join(root,'src/lib/membership.ts')}));
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/dates|@\/lib\/demandTracking|next\/link|\.\/account\/AccountProvider|\.\/SubscriptionBenefitSymbol)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:args.path==='convex/react'?`import{useState,useEffect}from'react';export function useQueries(requests){const[value,setValue]=useState(window.live);useEffect(()=>{window.setLive=value=>{window.live=value;setValue(value)}},[]);const subscribed=!!requests.stock;const readAttempt=requests.stock?.args?.readAttempt;useEffect(()=>{(window.stockSubscriptions??=[]).push(subscribed);if(subscribed) (window.stockReadAttempts??=[]).push(readAttempt??0)},[subscribed,readAttempt]);return subscribed?{stock:value}:{}}export const useAction=()=>window.refresh;export const useMutation=()=>async()=>{};`:args.path==='@cvx/_generated/api'?`export const api={analytics:{track:'track'},sync:{refreshCartStock:'refresh'},availability:{forCartLines:'live'}};`:args.path==='@/lib/dates'?`export const dayMs=x=>Date.parse(x+'T00:00:00Z');export const rentalDayMs=x=>Date.parse(String(x).slice(0,10)+'T00:00:00Z');`:args.path==='next/link'?`import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`:args.path==='./account/AccountProvider'?`export const useAccount=()=>({me:null});`:args.path==='./SubscriptionBenefitSymbol'?`import React from 'react';export const SubscriptionBenefitSymbol=()=> <span/>;`:`export async function recordUnavailableDemand(){}` }));
  }}]});
  const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(result.outputFiles[0].text)}response.end(`<!doctype html><div id="root"></div><script>const row=ok=>({ok,available:ok?1:0,demanded:1});window.live={grouped:{item:row(false)},lines:[row(false)]};window.calls=[];window.refresh=args=>new Promise((resolve,reject)=>window.calls.push({args,resolve,reject}));window.resolve=(index,ok)=>window.calls[index].resolve({checkedAt:Date.now(),availability:{item:row(ok)},lines:[row(ok)]});window.update=ok=>window.setLive({grouped:{item:row(ok)},lines:[row(ok)]});window.markRefreshRequired=()=>window.setLive({grouped:{item:{...row(true),stockStatus:'refresh_required'}},lines:[{...row(true),stockStatus:'refresh_required'}]});</script><script src="/bundle.js"></script>`)});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stock-recovery-'));
  const chrome=spawn(process.env.DBC_CHROME_BIN || '/usr/bin/google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  const exited = new Promise(resolve => {
    chrome.once('exit', resolve);
    chrome.once('error', resolve);
  });
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    const until=async expression=>{for(let attempt=0;attempt<100;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${expression}`)};
    await until('window.calls?.length===1');await browser.evaluate('window.resolve(0,false)');await until('window.stock?.ready && window.stock.lineAvailability?.[0]?.ok===false');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'Unavailable stock blocks checkout even with a membership offer');
    await until(`!!document.querySelector('[data-testid="add-membership"]')`);assert.match(await browser.evaluate(`document.querySelector('[data-testid="membership-upsell"] .membership-savings-amount').innerText`),/£11\.00/);
    await browser.evaluate(`document.querySelector('[data-testid="add-membership"]').click()`);await until(`document.querySelector('[data-testid="membership-upsell"]').dataset.membershipSelected==='true'`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'Selecting membership never overrides unavailable stock');
    await browser.evaluate('window.update(true)');await until('window.calls.length===2');assert.equal(await browser.evaluate('window.stock.ready'),false,'A live recovery must not bypass the fresh receipt');
    await browser.evaluate('window.update(false);window.resolve(1,true)');await until('window.calls.length===3');assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),false,'A fresh receipt cannot override a newer live unavailability');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'New unavailability blocks checkout immediately');await browser.evaluate('window.resolve(2,false)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===false');
    await browser.evaluate('window.update(true)');await until('window.calls.length===4');await browser.evaluate('window.resolve(3,true)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),false,'Checkout opens only after current live and refreshed stock agree');
    await browser.evaluate('window.update(false)');await until('window.calls.length===5');assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),false,'New unavailability blocks immediately before its refresh completes');await browser.evaluate('window.resolve(4,false)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===false');
    await browser.evaluate('window.update(true)');await until('window.calls.length===6');await browser.evaluate("window.changeDate('2030-01-02')");await until('window.calls.length===7');await browser.evaluate('window.resolve(6,false)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===false');await browser.evaluate('window.resolve(5,true)');await wait(100);assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),false,'An older request cannot overwrite the new basket receipt');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});await until('window.calls?.length===1 && !!window.setLive');await browser.evaluate('window.update(true)');await wait(100);assert.equal(await browser.evaluate('window.calls.length'),1,'A stock recovery waits for the existing request rather than racing it');await browser.evaluate('window.resolve(0,false)');await until('window.calls.length===2');assert.equal(await browser.evaluate('window.stock.ready'),false,'The recovered stock remains blocked until the follow-up receipt arrives');await browser.evaluate('window.resolve(1,true)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');
    await browser.evaluate('window.update(false)');await until('window.calls.length===3');await browser.evaluate('window.resolve(2,false)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===false');
    await browser.evaluate('window.markRefreshRequired()');await until('window.calls.length===4');assert.equal(await browser.evaluate('window.stock.ready'),false,'A shared-stock refresh marker triggers a fresh authoritative check');await browser.evaluate('window.resolve(3,true)');await wait(100);assert.equal(await browser.evaluate('window.calls.length'),4,'A refresh marker and its availability change share one authoritative check');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'A successful receipt does not override a stale live result');
    assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),null,'A stale marker is represented as unknown even when a live result carries true');
    await browser.evaluate('window.update(true)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');
    await browser.evaluate('window.update(null)');await until('window.stock.error && !window.stock.ready');
    assert.match(await browser.evaluate('document.querySelector("[data-testid=cart-stock-check]").innerText'),/Availability could not be checked.*Try again/s,'Unknown stock offers retry without falsely declaring it unavailable');
    await browser.evaluate('document.querySelector("[data-testid=cart-stock-check] button").click()');await until('window.calls.length===5');
    await browser.evaluate('window.update(true);window.resolve(4,true)');await until('window.calls.length===6');await browser.evaluate('window.resolve(5,true)');await until('window.stock.ready && !window.stock.error');
    await browser.evaluate('window.setLive(new Error("Could not find public function availability:forCartLines"))');
    await until('window.stock.error && !window.stock.ready');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'A failed live query blocks checkout without unmounting it');
    assert.match(await browser.evaluate('document.querySelector("[data-testid=cart-stock-check]").innerText'),/Availability could not be checked.*Try again/s);
    assert.doesNotMatch(await browser.evaluate('document.body.innerText'),/Could not find public function/i,'Provider details are not shown to renters');
    await browser.evaluate('window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange"))');
    await wait(100);
    assert.equal(await browser.evaluate('window.calls.length'),6,'A persistent query failure suppresses automatic stock calls');
    await browser.evaluate('document.querySelector("[data-testid=cart-stock-check] button").click()');
    await until('window.stockSubscriptions.slice(-2).join() === "false,true"');
    assert.equal(await browser.evaluate('window.calls.length'),6,'Manual retry reopens the subscription first');
    await browser.evaluate('window.update(true)');
    await until('window.calls.length===7');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'A recovered subscription waits for a new receipt');
    await browser.evaluate('window.resolve(6,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate('window.setLive(new Error("Transient stock query error"))');
    await until('window.stock.error && !window.stock.ready');
    await browser.evaluate('window.update(true)');
    await until('window.calls.length===8');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'Automatic recovery also waits for a fresh receipt');
    await browser.evaluate('window.resolve(7,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate('window.update(false)');
    await until('window.calls.length===9');
    await browser.evaluate('window.setLive(new Error("Stock query disappeared during refresh"))');
    await until('window.stock.error && !window.stock.ready');
    await browser.evaluate('window.resolve(8,true); window.update(true)');
    await until('window.calls.length===10');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'A receipt started before a query outage cannot unblock checkout after it');
    await browser.evaluate('window.resolve(9,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate('window.markRefreshRequired()');
    await until('window.calls.length===11');
    await browser.evaluate('window.calls[10].reject(new Error("Stock source temporarily unavailable"))');
    await until('window.stock.error && !window.stock.ready');
    await browser.evaluate('window.update(true)');
    await until('window.calls.length===12');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'Fresh live status alone cannot unblock checkout after a failed source refresh');
    await browser.evaluate('window.resolve(11,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate('window.stock.recheck(); undefined');
    await until('window.calls.length===13');
    await browser.evaluate('window.calls[12].resolve({checkedAt:Date.now(),availability:{},lines:[{available:1,demanded:1,ok:true}]})');
    await until('!window.stock.checking');
    assert.equal(await browser.evaluate('window.stock.ready || !window.stock.error'),false,
      'A receipt missing the requested listing group keeps checkout blocked and offers retry');
    await browser.evaluate('window.stock.recheck(); undefined');
    await until('window.calls.length===14');
    await browser.evaluate('window.resolve(13,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate(`(() => {
      const original=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>original(fn,ms===20000?140:ms,...args);
      void window.stock.recheck();
      window.setTimeout=original;
    })()`);
    await until('window.calls.length===15 && window.stock.error && !window.stock.ready');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'A timed-out check cannot unblock checkout');
    await browser.evaluate('window.stock.recheck(); undefined');
    await until('window.calls.length===16');
    await browser.evaluate('window.resolve(14,false); window.resolve(15,true)');
    await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `
      const originalSetTimeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) =>
        originalSetTimeout(callback, delay === 20000 ? 500 : delay, ...args);
    `});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    await until('window.calls?.length===1 && !!window.setLive');
    await browser.evaluate('window.setLive(undefined); window.resolve(0,true)');
    await until('window.stock.error && !window.stock.ready');
    assert.match(await browser.evaluate('document.querySelector("[data-testid=cart-stock-check]").innerText'),/Availability could not be checked.*Try again/s,
      'A silent live read must offer retry even after the authoritative refresh succeeds');
    await browser.evaluate('document.querySelector("[data-testid=cart-stock-check] button").click()');
    await until('window.stock.checking && !window.stock.error && window.stockReadAttempts.at(-1) === 1');
    await browser.evaluate('window.update(true)');
    await until('window.calls.length===2');
    assert.equal(await browser.evaluate('window.stock.ready'),false,'The retry requires a new receipt');
    await browser.evaluate('window.resolve(1,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate(`window.setLive({grouped:{item:{ok:true,available:1,demanded:1}},lines:[{ok:true,available:-1,demanded:1}]})`);
    await until('window.stock.error && !window.stock.ready');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="stock-gated-checkout"]').disabled`),true,'Malformed live stock cannot inherit an earlier positive receipt');
    await browser.evaluate(`window.setLive({grouped:{item:{ok:true,available:1,demanded:1}},lines:[{ok:true,available:1,demanded:2}]})`);
    assert.equal(await browser.evaluate('window.stock.ready'),false,'Live stock for a different demand cannot validate the previous receipt');
    await browser.evaluate(`window.setLive({grouped:{item:{ok:true,available:1,demanded:2}},lines:[{ok:true,available:1,demanded:1}]})`);
    assert.equal(await browser.evaluate('window.stock.ready'),false,'A mismatched grouped total cannot validate the basket either');
    await browser.evaluate('window.update(true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate(`(() => {
      const wrong = {ok:true,available:2,demanded:2};
      window.setLive({grouped:{item:wrong},lines:[wrong]});
      void window.stock.recheck();
    })()`);
    await until('window.calls.length===3');
    await browser.evaluate(`(() => {
      const wrong = {ok:true,available:2,demanded:2};
      window.calls[2].resolve({checkedAt:Date.now(),availability:{item:wrong},lines:[wrong]});
    })()`);
    await until('!window.stock.checking');
    assert.equal(await browser.evaluate('window.stock.error && !window.stock.ready'), true,
      'Live and refreshed responses for the same wrong quantity cannot authorize checkout');
    await browser.evaluate(`(() => {
      const empty = {ok:true,available:0,demanded:1};
      window.setLive({grouped:{item:empty},lines:[empty]});
      void window.stock.recheck();
    })()`);
    await until('window.calls.length===4');
    await browser.evaluate(`(() => {
      const empty = {ok:true,available:0,demanded:1};
      window.calls[3].resolve({checkedAt:Date.now(),availability:{item:empty},lines:[empty]});
    })()`);
    await until('!window.stock.checking');
    assert.equal(await browser.evaluate('window.stock.error && !window.stock.ready'), true,
      'An available verdict without stock cannot authorize checkout even when both responses agree');
    await browser.evaluate('window.update(true); void window.stock.recheck()');
    await until('window.calls.length===5');
    await browser.evaluate('window.resolve(4,true)');
    await until('window.stock.ready && !window.stock.error');
    await browser.evaluate(`(() => {
      const line = {ok:true,available:1,demanded:1};
      window.setLive({grouped:{item:{...line,demanded:2}},lines:[line,line]});
      window.repeatListing();
    })()`);
    await until('window.calls.length===6');
    await browser.evaluate(`(() => {
      const line = {ok:true,available:1,demanded:1};
      window.calls[5].resolve({checkedAt:Date.now(),availability:{item:{...line,demanded:2}},lines:[line,line]});
    })()`);
    await until('window.stock.ready && window.stock.lineAvailability.length===2');
    assert.equal(await browser.evaluate('window.stock.availability.item.available'),1,
      'One unit can satisfy two independently available, non-overlapping rentals');
    console.log('PASS reactive stock recovery: live query failures stay in the cart, retry safely, and wait for fresh authority before checkout. Synthetic browser fixture.');
  } finally {
    if(browser)browser.close();
    if(chrome.exitCode===null && chrome.signalCode===null)chrome.kill();
    await exited;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
